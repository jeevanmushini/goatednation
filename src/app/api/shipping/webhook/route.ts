import { NextRequest, NextResponse } from 'next/server';
import {
  verifyShiprocketWebhook,
  normalizeShiprocketOrderStatus,
  isOrderTransitionAllowed,
} from '../../../../lib/shiprocket';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';
import {
  claimOrderCouponRestored,
  claimOrderStockRestored,
  decrementCouponUsageInNeon,
  getOrderByIdFromNeon,
  markOrderDelivered,
  restoreProductStock,
  updateOrderStatusInNeon,
  saveOrderToNeon,
} from '../../../../lib/db/neon';
import { sendShippingUpdateEmail } from '../../../../lib/email/mailer';

/**
 * Shiprocket Webhook Handler
 * --------------------------
 * Configure this URL in Shiprocket Dashboard -> Settings -> API -> Webhooks:
 *   https://yourdomain.com/api/shipping/webhook
 * Authentication:
 *   Set Token (`x-api-key`) or HMAC (`x-shiprocket-hmac`) matching SHIPROCKET_WEBHOOK_SECRET.
 */
export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'goatednation-shiprocket-webhook',
    configured: Boolean(process.env.SHIPROCKET_WEBHOOK_SECRET),
  });
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const apiKey = req.headers.get('x-api-key');
    const signature = req.headers.get('x-shiprocket-hmac');

    // Verify token / HMAC when secret is configured; fail closed in production (SEC-04)
    if (process.env.SHIPROCKET_WEBHOOK_SECRET) {
      const isValid = verifyShiprocketWebhook(rawBody, { apiKey, signature });
      if (!isValid) {
        console.warn('[Shiprocket Webhook] Invalid webhook auth — request rejected');
        return NextResponse.json(
          { error: 'Invalid webhook authentication' },
          { status: 401 }
        );
      }
    } else if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { error: 'SHIPROCKET_WEBHOOK_SECRET is not configured in production' },
        { status: 500 }
      );
    }

    let event: Record<string, unknown> = {};
    if (rawBody.trim()) {
      try {
        event = JSON.parse(rawBody);
      } catch {
        return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
      }
    }

    const eventType = String(event.event || event.current_status || event.shipment_status || 'unknown');
    const awbCode = String(event.awb || event.awb_code || '').trim();
    const orderId = String(event.order_id || '').trim();
    const srOrderId = String(event.sr_order_id || '').trim();
    const shipmentId = String(event.shipment_id || '').trim();
    const currentStatusRaw = String(event.current_status || event.shipment_status || eventType);
    const courierName = String(event.courier_name || event.courier || '').trim();

    if (!orderId && !srOrderId && !awbCode && !shipmentId) {
      return NextResponse.json({
        received: true,
        test: true,
        message: 'Shiprocket webhook endpoint verified.',
      });
    }

    const candidateKeys = [orderId, srOrderId, awbCode, shipmentId].filter(Boolean);
    let existingOrder = null;
    for (const key of candidateKeys) {
      existingOrder = await getOrderByIdFromNeon(key);
      if (existingOrder) break;
    }

    // Record raw event in shipping ledger without logging sensitive PII to console
    const record = await recordShipmentEvent({
      orderId: existingOrder?.id || orderId || srOrderId,
      awbCode,
      shipmentId,
      status: currentStatusRaw,
      eventType,
      details: {
        currentStatus: currentStatusRaw,
        courierName: courierName || undefined,
        awbCode: awbCode || undefined,
        etd: event.etd,
        scansCount: Array.isArray(event.scans) ? event.scans.length : 0,
      },
    });

    console.info('[Shiprocket Webhook] Handled:', {
      eventType,
      orderId: existingOrder?.id || orderId || srOrderId,
      awbCode: awbCode || undefined,
      currentStatus: currentStatusRaw,
      timestamp: new Date().toISOString(),
    });

    if (!existingOrder) {
      return NextResponse.json({
        received: true,
        matched: false,
        event: eventType,
        record,
      });
    }

    // Normalize state safely (prevents 'UNDELIVERED' matching 'DELIVERED' or backwards transitions)
    const normalizedStatus = normalizeShiprocketOrderStatus(currentStatusRaw);
    let transitionApplied = false;

    if (normalizedStatus) {
      if (isOrderTransitionAllowed(existingOrder.status, normalizedStatus)) {
        const targetId = existingOrder.id;
        if (normalizedStatus === 'DELIVERED') {
          await markOrderDelivered(targetId).catch((err) => {
            console.warn('[Shiprocket Webhook] Failed to mark order delivered:', err);
          });
        } else {
          await updateOrderStatusInNeon(targetId, normalizedStatus, awbCode || undefined).catch(() => {});
        }
        await saveOrderToNeon({
          id: targetId,
          awbCode: awbCode || existingOrder.awbCode,
          shipmentId: shipmentId || existingOrder.shipmentId,
          courierName: courierName || existingOrder.courierName,
          trackingSyncedAt: new Date().toISOString(),
          lastShippingError: normalizedStatus === 'NDR' ? currentStatusRaw : '',
          status: normalizedStatus,
          items: [],
        }).catch(() => {});
        transitionApplied = existingOrder.status !== normalizedStatus;
        if (
          transitionApplied &&
          (normalizedStatus === 'RTO' || normalizedStatus === 'CANCELLED')
        ) {
          const orderItems = (existingOrder.items || []) as Array<{
            productId?: string;
            sku?: string;
            quantity?: number;
            units?: number;
          }>;
          if (orderItems.length > 0) {
            const canRestoreStock = await claimOrderStockRestored(targetId).catch(() => false);
            if (canRestoreStock) {
              await restoreProductStock(orderItems).catch(() => {});
            }
          }
          if (existingOrder.couponCode) {
            const canRestoreCoupon = await claimOrderCouponRestored(targetId).catch(() => false);
            if (canRestoreCoupon) {
              await decrementCouponUsageInNeon(existingOrder.couponCode).catch(() => {});
            }
          }
        }
      }
    } else {
      await saveOrderToNeon({
        id: existingOrder.id,
        awbCode: awbCode || existingOrder.awbCode,
        shipmentId: shipmentId || existingOrder.shipmentId,
        courierName: courierName || existingOrder.courierName,
        trackingSyncedAt: new Date().toISOString(),
        status: existingOrder.status,
        items: [],
      }).catch(() => {});
    }

    // Dispatch milestone email only on genuine state transitions (prevents duplicate emails on retries)
    const shouldNotifyCustomer =
      transitionApplied &&
      (normalizedStatus === 'IN_TRANSIT' ||
        normalizedStatus === 'OUT_FOR_DELIVERY' ||
        normalizedStatus === 'DELIVERED');

    if (shouldNotifyCustomer && existingOrder?.userEmail) {
      const addr = (existingOrder.shippingAddress || {}) as Record<string, string>;
      sendShippingUpdateEmail({
        to: existingOrder.userEmail,
        orderId: existingOrder.id,
        customerName: addr.customerName || 'Collector',
        awbCode: awbCode || existingOrder.awbCode,
        courierName: courierName || existingOrder.courierName || 'Shiprocket Express',
        status: currentStatusRaw,
      }).catch((err) => {
        console.warn('[Shiprocket Webhook] Shipping email dispatch notice:', err);
      });
    }

    return NextResponse.json({
      received: true,
      event: eventType,
      normalizedStatus,
      transitionApplied,
      record,
    });
  } catch (error) {
    console.error('[Shiprocket Webhook] Processing error:', error);
    return NextResponse.json(
      { error: 'Webhook processing failed' },
      { status: 500 }
    );
  }
}
