import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import {
  saveOrderToNeon,
  getOrderByIdFromNeon,
  markCheckoutRecovered,
  incrementCouponUsageInNeon,
} from '../../../../lib/db/neon';
import { createShiprocketOrder } from '../../../../lib/shiprocket';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';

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

    const payload = JSON.parse(rawBody);
    console.log(`[Razorpay Webhook] Received event: ${payload.event}`);

    // Handle payment.captured and order.paid (BUG-04 & PROD-04)
    if (payload.event === 'payment.captured' || payload.event === 'order.paid') {
      const paymentEntity = payload.payload?.payment?.entity;
      const orderId = paymentEntity?.order_id || `ord_${Date.now()}`;
      const paymentId = paymentEntity?.id;
      const email = paymentEntity?.email || '';
      const amount = paymentEntity?.amount ? paymentEntity.amount / 100 : 0;

      console.log(`[Razorpay Webhook] Payment verified: orderId=${orderId}, paymentId=${paymentId}, email=${email}`);

      // Persist order details to Neon Postgres database
      const existing = await getOrderByIdFromNeon(orderId);
      await saveOrderToNeon({
        id: orderId,
        userEmail: email || existing?.userEmail,
        razorpayOrderId: paymentEntity?.order_id,
        razorpayPaymentId: paymentId,
        status: 'PAID',
        items: paymentEntity?.notes?.items ? JSON.parse(paymentEntity.notes.items) : [],
        shippingAddress: paymentEntity?.notes?.address ? JSON.parse(paymentEntity.notes.address) : {},
        totalAmount: amount,
      }).catch((err) => {
        console.warn('[Razorpay Webhook] Failed to record order in Neon:', err);
      });

      const order = await getOrderByIdFromNeon(orderId);
      if (order?.userEmail) {
        await markCheckoutRecovered(order.userEmail).catch(() => {});
      }
      if (order?.couponCode && existing?.status !== 'PAID' && existing?.status !== 'CONFIRMED') {
        await incrementCouponUsageInNeon(order.couponCode).catch(() => {});
      }

      // Idempotent server-side Shiprocket booking if not already manifested (SHIP-06)
      const addr = (order?.shippingAddress || {}) as Record<string, string>;
      if (order && !order.shiprocketOrderId && addr.pincode && (order.items?.length || 0) > 0) {
        try {
          const itemsList = (order.items || []) as Array<Record<string, unknown>>;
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
            subtotal: Number(order.totalAmount || 0) + Number(order.discountAmount || 0),
            shippingCharge: 0,
            discount: Number(order.discountAmount || 0),
            couponCode: order.couponCode,
            items: itemsList.map((i) => ({
              name: String(i.name || i.title || 'Syndicate Garment'),
              sku: String(i.sku || i.productId || 'GN-SKU'),
              units: Number(i.units || i.quantity || 1),
              sellingPrice: Number(i.sellingPrice || i.price || 0),
            })),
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
          }
        } catch (srErr) {
          console.warn('[Razorpay Webhook] Shiprocket fallback notice:', srErr);
        }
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
