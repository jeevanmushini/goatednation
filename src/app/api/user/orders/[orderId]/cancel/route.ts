import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/adminAuth';
import {
  getOrderByIdFromNeon,
  updateOrderStatusInNeon,
  claimOrderCancelling,
  restoreProductStock,
  claimOrderStockRestored,
  claimOrderCouponRestored,
  decrementCouponUsageInNeon,
  saveOrderToNeon,
} from '@/lib/db/neon';
import { cancelShiprocketOrder } from '@/lib/shiprocket';
import { refundRazorpayPayment } from '@/lib/razorpay';
import { sendRefundConfirmationEmail } from '@/lib/email/mailer';
import { recordShipmentEvent } from '@/lib/shippingLedger';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  const auth = requireAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const { orderId } = await context.params;
    const order = await getOrderByIdFromNeon(orderId);

    if (!order) {
      return NextResponse.json(
        { success: false, error: 'Order not found.' },
        { status: 404 }
      );
    }

    const callerEmail = auth.payload.email.toLowerCase().trim();
    const ownerEmail = (order.userEmail || '').toLowerCase().trim();
    if (auth.payload.role !== 'ADMIN' && ownerEmail !== callerEmail) {
      return NextResponse.json(
        { success: false, error: 'You are not authorized to cancel this order.' },
        { status: 403 }
      );
    }

    const statusUpper = (order.status || 'CONFIRMED').toUpperCase();
    if (statusUpper === 'DELIVERED') {
      return NextResponse.json(
        {
          success: false,
          error: 'This order has already been delivered. Please use Return / Exchange instead.',
        },
        { status: 400 }
      );
    }
    if (statusUpper === 'CANCELLED' || statusUpper === 'REFUNDED') {
      return NextResponse.json(
        { success: false, error: 'This order has already been cancelled.' },
        { status: 400 }
      );
    }
    if (statusUpper === 'RETURN_REQUESTED') {
      return NextResponse.json(
        { success: false, error: 'A return is already in progress for this order.' },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const reason = String(body.reason || 'Cancelled by customer before delivery').trim();

    // Atomically lock order to CANCELLING to prevent duplicate concurrent refunds
    const claimed = await claimOrderCancelling(order.id);
    if (!claimed) {
      return NextResponse.json(
        { success: false, error: 'Order cancellation is already in progress or completed.' },
        { status: 409 }
      );
    }

    // Cancel shipment in Shiprocket if booked
    if (order.shiprocketOrderId && /^\d+$/.test(String(order.shiprocketOrderId))) {
      const srCancel = await cancelShiprocketOrder([Number(order.shiprocketOrderId)]);
      if (!srCancel.success) {
        // Restore previous status so customer isn't stuck in CANCELLING
        await updateOrderStatusInNeon(order.id, statusUpper).catch(() => { });
        const msg =
          statusUpper === 'IN_TRANSIT' || statusUpper === 'OUT_FOR_DELIVERY'
            ? 'Your parcel is already out with the courier and cannot be stopped mid-transit. Please refuse delivery at your doorstep—once it returns to us, any prepaid amount will be refunded automatically.'
            : srCancel.error || 'Could not cancel shipment with courier. Please try again or contact support.';
        return NextResponse.json(
          { success: false, error: msg },
          { status: 400 }
        );
      }
    }

    // Automatically refund prepaid Razorpay payments
    let refundId: string | undefined;
    let finalStatus = 'CANCELLED';
    if (order.razorpayPaymentId && order.razorpayPaymentId.trim() !== '') {
      const refundRes = await refundRazorpayPayment(
        order.razorpayPaymentId,
        order.totalAmount,
        { orderId: order.id, reason }
      );
      if (!refundRes.success) {
        await updateOrderStatusInNeon(order.id, 'CANCELLED').catch(() => { });
        return NextResponse.json(
          {
            success: false,
            error:
              refundRes.error ||
              'Order shipment was cancelled, but automatic Razorpay refund failed. Please contact support with your Order ID for manual refund.',
          },
          { status: 502 }
        );
      }
      refundId = refundRes.refundId;
      finalStatus = 'REFUNDED';
    }

    await saveOrderToNeon({
      id: order.id,
      status: finalStatus,
      refundId,
      refundAmount: refundId ? Number(order.totalAmount || 0) : undefined,
      refundStatus: refundId ? 'processed' : undefined,
      items: [],
    });

    const orderItems = (order.items || []) as Array<{
      productId?: string;
      sku?: string;
      quantity?: number;
      units?: number;
    }>;
    if (orderItems.length > 0) {
      const canRestoreStock = await claimOrderStockRestored(order.id).catch(() => false);
      if (canRestoreStock) {
        await restoreProductStock(
          orderItems.map((i) => ({
            productId: i.productId ? String(i.productId) : undefined,
            sku: i.sku ? String(i.sku) : undefined,
            quantity: Number(i.quantity || i.units || 1),
          }))
        ).catch(() => {});
      }
    }

    if (order.couponCode) {
      const canRestoreCoupon = await claimOrderCouponRestored(order.id).catch(() => false);
      if (canRestoreCoupon) {
        await decrementCouponUsageInNeon(order.couponCode).catch(() => {});
      }
    }

    recordShipmentEvent({
      orderId: order.id,
      awbCode: order.awbCode || '',
      shipmentId: order.shiprocketOrderId || '',
      status: finalStatus,
      eventType: 'ORDER_CANCELLED',
      details: { reason, refundId, cancelledBy: callerEmail },
    });

    if (refundId && order.userEmail) {
      const addr = (order.shippingAddress || {}) as Record<string, string>;
      await sendRefundConfirmationEmail({
        to: order.userEmail,
        customerName: addr.customerName || 'Customer',
        orderId: order.id,
        refundId,
        amount: Number(order.totalAmount || 0),
        reason: `Order cancelled: ${reason}`,
      }).catch(() => { });
    }

    return NextResponse.json({
      success: true,
      status: finalStatus,
      refundId,
      message: refundId
        ? `Order #${order.id} cancelled. Full refund (${refundId}) has been initiated and will reflect in 3–5 business days.`
        : `Order #${order.id} has been cancelled.`,
    });
  } catch (error) {
    console.error('[Customer Cancel Order API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to cancel order. Please contact support.' },
      { status: 500 }
    );
  }
}
