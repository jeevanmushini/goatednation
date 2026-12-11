import { NextRequest, NextResponse } from 'next/server';
import { verifyRazorpayPayment, fetchRazorpayPayment } from '../../../../lib/razorpay';
import { PaymentVerificationRequest } from '../../../../types/payment';
import {
  saveOrderToNeon,
  getOrderByIdFromNeon,
  markCheckoutRecovered,
  incrementCouponUsageInNeon,
  claimOrderPaidTransition,
  claimOrderCouponCounted,
  decrementProductStock,
} from '../../../../lib/db/neon';
import { sendOrderConfirmationEmail } from '../../../../lib/email/mailer';
import { createShiprocketOrder } from '../../../../lib/shiprocket';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';

export async function POST(req: NextRequest) {
  try {
    const body: PaymentVerificationRequest = await req.json();

    if (!body.razorpay_order_id || !body.razorpay_payment_id || !body.razorpay_signature) {
      return NextResponse.json(
        { success: false, error: 'Order ID, Payment ID, and signature are required' },
        { status: 400 }
      );
    }

    const verification = verifyRazorpayPayment(body);

    if (verification.verified) {
      const existingOrder = await getOrderByIdFromNeon(body.razorpay_order_id);

      // Verify payment state, currency, order_id, and amount directly with Razorpay when live keys are active
      const livePayment = await fetchRazorpayPayment(body.razorpay_payment_id).catch((err) => {
        console.error('[Payment Verify] Live Razorpay payment fetch failed:', err);
        throw err;
      });
      if (livePayment) {
        if (livePayment.status !== 'captured') {
          return NextResponse.json(
            { success: false, error: `Payment is not captured (status: ${livePayment.status})` },
            { status: 400 }
          );
        }
        if (livePayment.currency !== 'INR') {
          return NextResponse.json(
            { success: false, error: 'Invalid payment currency.' },
            { status: 400 }
          );
        }
        if (livePayment.order_id && livePayment.order_id !== body.razorpay_order_id) {
          return NextResponse.json(
            { success: false, error: 'Payment does not belong to this order.' },
            { status: 400 }
          );
        }
        if (
          existingOrder?.totalAmount &&
          Math.round(existingOrder.totalAmount * 100) !== livePayment.amount
        ) {
          return NextResponse.json(
            { success: false, error: 'Paid amount mismatch detected.' },
            { status: 400 }
          );
        }
      }

      // Atomically claim PENDING -> PAID transition to prevent duplicate stock/coupon/email side effects
      let didTransitionToPaid = false;
      if (existingOrder) {
        didTransitionToPaid = await claimOrderPaidTransition(
          body.razorpay_order_id,
          body.razorpay_payment_id
        );
      } else {
        if (!livePayment) {
          return NextResponse.json(
            { success: false, error: 'Order record not found for verification.' },
            { status: 404 }
          );
        }
        await saveOrderToNeon({
          id: body.razorpay_order_id,
          razorpayOrderId: body.razorpay_order_id,
          razorpayPaymentId: body.razorpay_payment_id,
          totalAmount: Math.round(Number(livePayment.amount || 0) / 100),
          status: 'PAID',
          items: [],
        }).catch((err) => {
          console.warn('[Payment Verify] Failed to update order in Neon:', err);
        });
        didTransitionToPaid = true;
      }

      const order = await getOrderByIdFromNeon(body.razorpay_order_id);

      if (didTransitionToPaid && order) {
        const orderItems = (order.items || []) as Array<{ productId?: string; quantity?: number; units?: number }>;
        if (orderItems.length > 0) {
          const stockRes = await decrementProductStock(
            orderItems
              .filter((i) => i.productId)
              .map((i) => ({ productId: String(i.productId), quantity: Number(i.quantity || i.units || 1) }))
          ).catch((err) => ({ success: false, error: err instanceof Error ? err.message : 'Stock error' }));
          if (!stockRes.success) {
            console.error(`[Payment Verify] Stock exhaustion alert for order ${order.id}: ${stockRes.error}`);
            const { refundRazorpayPayment } = await import('../../../../lib/razorpay');
            const refund = await refundRazorpayPayment(
              body.razorpay_payment_id,
              livePayment?.amount,
              { reason: 'Auto-refund: insufficient stock on capture', order_id: order.id }
            ).catch(() => ({ success: false, error: 'Auto-refund failed' }));
            await saveOrderToNeon({
              id: order.id,
              status: refund.success ? 'REFUNDED' : order.status,
              lastShippingError: `Stock check alert: ${stockRes.error || 'Insufficient stock'}${refund.success ? ' (Auto-refunded)' : ''}`,
              items: [],
            }).catch(() => { });
            return NextResponse.json(
              {
                success: false,
                error: refund.success
                  ? 'Item went out of stock during checkout. Your payment has been automatically refunded.'
                  : 'Item went out of stock during checkout. Please contact support for an immediate refund.',
              },
              { status: 409 }
            );
          }
        }
      }

      if (order?.couponCode) {
        const claimedCoupon = await claimOrderCouponCounted(order.id).catch(() => false);
        if (claimedCoupon) {
          await incrementCouponUsageInNeon(order.couponCode).catch(() => { });
        }
      }

      if (order?.userEmail) {
        await markCheckoutRecovered(order.userEmail).catch(() => { });
      }

      // Idempotent server-side Shiprocket booking if not already created (SHIP-06)
      const addr = (order?.shippingAddress || {}) as Record<string, string>;
      if (order && !order.shiprocketOrderId && addr.pincode && (order.items?.length || 0) > 0) {
        try {
          const itemsList = (order.items || []) as Array<Record<string, unknown>>;
          const shippingFee = Number(order.shippingCharge || 0);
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
            subtotal: Math.max(1, Number(order.totalAmount || 0) + Number(order.discountAmount || 0) - shippingFee),
            shippingCharge: shippingFee,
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
          console.warn('[Payment Verify] Server-side Shiprocket fallback notice:', srErr);
        }
      }

      // Dispatch Order Confirmation Email (only once on PAID transition)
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
            customerName: addr.customerName || 'Collector',
            items: emailItems,
            subtotal: computedSubtotal,
            shippingCharge: Number(order.shippingCharge || 0),
            discount: Number(order.discountAmount || 0),
            totalAmount: order.totalAmount || 0,
            shippingAddress: addr,
          });
        } catch (err) {
          console.warn('[Payment Verify] Confirmation email notice:', err);
        }
      }

      return NextResponse.json({
        success: true,
        data: verification,
      });
    } else {
      return NextResponse.json(
        { success: false, error: verification.message },
        { status: 400 }
      );
    }
  } catch (error) {
    console.error('Payment verification error:', error);
    return NextResponse.json(
      { success: false, error: 'Error during payment verification' },
      { status: 500 }
    );
  }
}
