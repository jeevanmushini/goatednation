import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import {
  saveOrderToNeon,
  getOrderByIdFromNeon,
  markCheckoutRecovered,
  incrementCouponUsageInNeon,
  claimOrderPaidTransition,
  claimOrderCouponCounted,
  decrementProductStock,
} from '../../../../lib/db/neon';
import { createShiprocketOrder } from '../../../../lib/shiprocket';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';
import { sendOrderConfirmationEmail } from '../../../../lib/email/mailer';

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-razorpay-signature');
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

    // Enforce mandatory signature validation (SEC-06)
    if (webhookSecret) {
      if (!signature) {
        return NextResponse.json(
          { success: false, error: 'Missing x-razorpay-signature header' },
          { status: 401 }
        );
      }

      const expectedSignature = crypto
        .createHmac('sha256', webhookSecret)
        .update(rawBody)
        .digest('hex');

      const expBuf = Buffer.from(expectedSignature, 'hex');
      const sigBuf = Buffer.from(signature, 'hex');
      if (expBuf.length !== sigBuf.length || !crypto.timingSafeEqual(expBuf, sigBuf)) {
        return NextResponse.json(
          { success: false, error: 'Invalid webhook signature' },
          { status: 400 }
        );
      }
    } else if (process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { success: false, error: 'Webhook secret not configured on production' },
        { status: 500 }
      );
    }

    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { success: false, error: 'Malformed JSON payload' },
        { status: 400 }
      );
    }

    const event = String(payload.event || '');
    console.log(`[Razorpay Webhook] Received event: ${event}`);

    const webhookPayload = (payload.payload || {}) as Record<string, { entity?: Record<string, unknown> }>;

    // Handle payment.captured and order.paid (BUG-04 & PROD-04)
    if (event === 'payment.captured' || event === 'order.paid') {
      const paymentEntity = webhookPayload.payment?.entity as
        | {
            id?: string;
            order_id?: string;
            email?: string;
            amount?: number;
            currency?: string;
            notes?: { items?: string; address?: string };
          }
        | undefined;
      const orderId = paymentEntity?.order_id;
      if (!orderId) {
        return NextResponse.json({ status: 'ignored', reason: 'missing order_id' });
      }
      if (paymentEntity?.currency && paymentEntity.currency !== 'INR') {
        return NextResponse.json(
          { success: false, error: 'Unsupported payment currency' },
          { status: 400 }
        );
      }
      const paymentId = paymentEntity?.id || '';
      const email = paymentEntity?.email || '';
      const amount = paymentEntity?.amount ? paymentEntity.amount / 100 : 0;

      console.log(`[Razorpay Webhook] Payment verified: orderId=${orderId}, paymentId=${paymentId}, email=${email}`);

      const existing = await getOrderByIdFromNeon(orderId);
      if (
        existing?.totalAmount &&
        Math.round(existing.totalAmount * 100) !== Math.round(amount * 100)
      ) {
        console.error(`[Razorpay Webhook] Amount mismatch for ${orderId}: expected ${existing.totalAmount}, got ${amount}`);
        return NextResponse.json(
          { success: false, error: 'Order amount mismatch' },
          { status: 400 }
        );
      }

      let didTransitionToPaid = false;
      if (existing) {
        didTransitionToPaid = await claimOrderPaidTransition(orderId, paymentId);
      } else {
        await saveOrderToNeon({
          id: orderId,
          userEmail: email || undefined,
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          status: 'PAID',
          items: safeJsonParse(paymentEntity?.notes?.items, []),
          shippingAddress: safeJsonParse(paymentEntity?.notes?.address, {}),
          totalAmount: amount,
        }).catch((err) => {
          console.warn('[Razorpay Webhook] Failed to record order in Neon:', err);
        });
        didTransitionToPaid = true;
      }

      const order = await getOrderByIdFromNeon(orderId);
      if (didTransitionToPaid && order) {
        const orderItems = (order.items || []) as Array<{ productId?: string; quantity?: number; units?: number }>;
        if (orderItems.length > 0) {
          const stockRes = await decrementProductStock(
            orderItems
              .filter((i) => i.productId)
              .map((i) => ({ productId: String(i.productId), quantity: Number(i.quantity || i.units || 1) }))
          ).catch((err) => ({ success: false, error: err instanceof Error ? err.message : 'Stock error' }));
          if (!stockRes.success) {
            console.error(`[Razorpay Webhook] Stock exhaustion alert for order ${order.id}: ${stockRes.error}`);
            await saveOrderToNeon({
              id: order.id,
              lastShippingError: `Stock check alert: ${stockRes.error || 'Insufficient stock'}`,
              items: [],
            }).catch(() => {});
          }
        }
      }

      if (order?.userEmail) {
        await markCheckoutRecovered(order.userEmail).catch(() => {});
      }
      if (order?.couponCode) {
        const claimedCoupon = await claimOrderCouponCounted(order.id).catch(() => false);
        if (claimedCoupon) {
          await incrementCouponUsageInNeon(order.couponCode).catch(() => {});
        }
      }

      // Idempotent server-side Shiprocket booking if not already manifested (SHIP-06)
      const addr = (order?.shippingAddress || {}) as Record<string, string>;
      if (order && !order.shiprocketOrderId && addr.pincode && (order.items?.length || 0) > 0) {
        try {
          const itemsList = (order.items || []) as Array<Record<string, unknown>>;
          const shippingFee = Number(order.shippingCharge || 0);
          const mappedItems = itemsList.map((i) => ({
            name: String(i.name || i.title || 'Syndicate Garment'),
            sku: String(i.sku || i.productId || 'GN-SKU'),
            units: Math.max(1, Number(i.units || i.quantity || 1)),
            sellingPrice: Math.max(1, Number(i.sellingPrice || i.price || 1)),
          }));
          const itemsSubtotal = Math.max(
            1,
            mappedItems.reduce((s, it) => s + it.sellingPrice * it.units, 0)
          );
          const effectiveDiscount = Math.max(
            Number(order.discountAmount || 0),
            Math.max(0, itemsSubtotal + shippingFee - Number(order.totalAmount || 0))
          );
          const sr = await createShiprocketOrder({
            orderId: order.id,
            orderDate: order.createdAt || new Date().toISOString(),
            customerName: addr.customerName || addr.name || 'Collector',
            email: order.userEmail || '',
            phone: addr.phone || '',
            address: addr.address || '',
            city: addr.city || '',
            state: addr.state || '',
            pincode: addr.pincode,
            paymentMethod: 'Prepaid',
            subtotal: itemsSubtotal,
            shippingCharge: shippingFee,
            discount: effectiveDiscount,
            couponCode: order.couponCode,
            items: mappedItems,
          });
          if (sr.success) {
            await saveOrderToNeon({
              id: order.id,
              shiprocketOrderId: sr.orderId ? String(sr.orderId) : undefined,
              shipmentId: sr.shipmentId ? String(sr.shipmentId) : undefined,
              awbCode: sr.awbCode || undefined,
              courierName: sr.courierName || undefined,
              labelUrl: sr.labelUrl || undefined,
              packageWeight: sr.packageWeight,
              trackingSyncedAt: new Date().toISOString(),
              lastShippingError: '',
              status: 'CONFIRMED',
              items: [],
            });
            recordShipmentEvent({
              orderId: order.id,
              awbCode: sr.awbCode || '',
              shipmentId: String(sr.shipmentId || ''),
              status: 'CONFIRMED',
              eventType: 'SHIPMENT_BOOKED',
              details: sr,
            });
          } else {
            await saveOrderToNeon({
              id: order.id,
              lastShippingError: sr.error || 'Shiprocket booking rejected during webhook.',
              trackingSyncedAt: new Date().toISOString(),
              status: order.status,
              items: [],
            }).catch(() => {});
          }
        } catch (srErr) {
          const msg = srErr instanceof Error ? srErr.message : 'Shiprocket booking error';
          console.warn('[Razorpay Webhook] Shiprocket fallback notice:', srErr);
          await saveOrderToNeon({
            id: order.id,
            lastShippingError: msg,
            trackingSyncedAt: new Date().toISOString(),
            status: order.status,
            items: [],
          }).catch(() => {});
        }
      }

      if (didTransitionToPaid && order && order.userEmail) {
        try {
          const emailItems = ((order.items as Array<Record<string, unknown>>) || []).map((i) => ({
            title: String(i.title || i.name || 'Syndicate Garment'),
            price: Number(i.price || i.sellingPrice || i.selling_price || 0),
            quantity: Number(i.quantity || i.units || 1),
            size: (i.size as string) || undefined,
            color: (i.color as string) || undefined,
            image: typeof i.image === 'string' && i.image.trim() ? i.image.trim() : undefined,
          }));
          const computedSubtotal =
            emailItems.reduce((sum, i) => sum + i.price * i.quantity, 0) ||
            Number(order.totalAmount || 0) + Number(order.discountAmount || 0);
          await sendOrderConfirmationEmail({
            to: order.userEmail,
            orderId: order.id,
            customerName: addr.customerName || addr.name || 'Collector',
            items: emailItems,
            subtotal: computedSubtotal,
            shippingCharge: Number(order.shippingCharge || 0),
            discount: Number(order.discountAmount || 0),
            totalAmount: order.totalAmount || 0,
            shippingAddress: addr,
          });
        } catch (emailErr) {
          console.warn('[Razorpay Webhook] Confirmation email notice:', emailErr);
        }
      }
    } else if (event === 'payment.failed') {
      const paymentEntity = webhookPayload.payment?.entity as { order_id?: string } | undefined;
      const orderId = paymentEntity?.order_id;
      if (orderId) {
        const existing = await getOrderByIdFromNeon(orderId);
        if (existing && existing.status === 'PENDING') {
          await saveOrderToNeon({
            id: orderId,
            status: 'PAYMENT_FAILED',
            items: [],
          }).catch(() => {});
        }
      }
    } else if (event === 'refund.processed' || event === 'refund.created') {
      const refundEntity = webhookPayload.refund?.entity as
        | { id?: string; payment_id?: string; amount?: number; status?: string; notes?: { orderId?: string } }
        | undefined;
      const paymentEntity = webhookPayload.payment?.entity as { order_id?: string } | undefined;
      const orderId = paymentEntity?.order_id || refundEntity?.notes?.orderId;
      if (orderId && refundEntity?.id) {
        const existingForRefund = await getOrderByIdFromNeon(orderId).catch(() => null);
        const existingStatus = String(existingForRefund?.status || '').toUpperCase();
        const nextStatus =
          event === 'refund.processed'
            ? 'REFUNDED'
            : existingStatus === 'REFUNDED'
            ? 'REFUNDED'
            : 'REFUND_INITIATED';
        await saveOrderToNeon({
          id: orderId,
          status: nextStatus,
          refundId: refundEntity.id,
          refundAmount: refundEntity.amount ? refundEntity.amount / 100 : undefined,
          refundStatus: refundEntity.status || (event === 'refund.processed' ? 'processed' : 'created'),
          items: [],
        }).catch(() => {});
      }
    }

    return NextResponse.json({ status: 'ok', received: true });
  } catch (error) {
    console.error('Webhook error:', error);
    return NextResponse.json(
      { success: false, error: 'Webhook processing error' },
      { status: 500 }
    );
  }
}
