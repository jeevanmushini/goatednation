import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/adminAuth';
import {
  getOrderByIdFromNeon,
  updateOrderStatusInNeon,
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

    // Cancel shipment in Shiprocket if booked
    if (order.shiprocketOrderId && /^\d+$/.test(String(order.shiprocketOrderId))) {
      const srCancel = await cancelShiprocketOrder([Number(order.shiprocketOrderId)]);
      if (!srCancel.success && (statusUpper === 'IN_TRANSIT' || statusUpper === 'OUT_FOR_DELIVERY')) {
        return NextResponse.json(
          {
            success: false,
            error:
              'Your parcel is already out with the courier and cannot be stopped mid-transit. Please refuse delivery at your doorstep—once it returns to us, any prepaid amount will be refunded automatically.',
          },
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
      if (refundRes.success) {
        refundId = refundRes.refundId;
        finalStatus = 'REFUNDED';
      }
    }

    await updateOrderStatusInNeon(order.id, finalStatus);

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
      }).catch(() => {});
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
