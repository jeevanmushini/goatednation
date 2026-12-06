import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/adminAuth';
import {
  getTicketByIdFromNeon,
  updateTicketInNeon,
  addTicketMessageInNeon,
  getOrderByIdFromNeon,
  saveOrderToNeon,
  restoreProductStock,
  claimOrderStockRestored,
  claimOrderCouponRestored,
  decrementCouponUsageInNeon,
} from '@/lib/db/neon';
import { refundRazorpayPayment } from '@/lib/razorpay';
import { sendTicketResolvedEmail, sendRefundConfirmationEmail } from '@/lib/email/mailer';
import { TicketMessage } from '@/types/ticket';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ ticketId: string }> }
) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) return auth.response;

    const { ticketId } = await params;
    const ticket = await getTicketByIdFromNeon(ticketId);

    if (!ticket) {
      return NextResponse.json(
        { success: false, error: 'Ticket not found.' },
        { status: 404 }
      );
    }

    if (ticket.status === 'RESOLVED' && ticket.resolutionNotes?.includes('Refund ID:')) {
      return NextResponse.json(
        { success: false, error: 'A refund has already been executed for this ticket.' },
        { status: 409 }
      );
    }

    const body = await req.json();
    const paymentId = body.paymentId || ticket.paymentDetails?.paymentId;
    const rawAmount = body.amount !== undefined ? Number(body.amount) : ticket.paymentDetails?.amount;
    const reason = body.reason || 'Support Desk refund execution';

    if (!paymentId) {
      return NextResponse.json(
        { success: false, error: 'Razorpay Payment ID is required for refund execution.' },
        { status: 400 }
      );
    }

    if (rawAmount !== undefined && (!Number.isFinite(rawAmount) || rawAmount <= 0)) {
      return NextResponse.json(
        { success: false, error: 'Refund amount must be a positive number.' },
        { status: 400 }
      );
    }

    const existingOrder = ticket.orderId ? await getOrderByIdFromNeon(ticket.orderId) : null;
    if (existingOrder?.status === 'REFUNDED') {
      return NextResponse.json(
        { success: false, error: 'This order has already been refunded.' },
        { status: 409 }
      );
    }

    const maxRefundable = existingOrder?.totalAmount || ticket.paymentDetails?.amount;
    const priorRefunded = Number(existingOrder?.refundAmount || 0);
    const remainingRefundable =
      maxRefundable != null ? Math.max(0, Number(maxRefundable) - priorRefunded) : undefined;
    if (rawAmount !== undefined && remainingRefundable !== undefined && rawAmount > remainingRefundable) {
      return NextResponse.json(
        {
          success: false,
          error: `Refund amount (₹${rawAmount}) cannot exceed remaining refundable balance (₹${remainingRefundable}).`,
        },
        { status: 400 }
      );
    }
    const amount = rawAmount;

    const refundRes = await refundRazorpayPayment(paymentId, amount, {
      ticketNumber: ticket.ticketNumber,
      reason,
    });

    if (!refundRes.success) {
      return NextResponse.json(
        { success: false, error: refundRes.error || 'Failed to execute Razorpay refund.' },
        { status: 400 }
      );
    }

    const refundId = refundRes.refundId || `rfnd_${Date.now()}`;
    const resolutionNotes = `Razorpay refund executed successfully. Refund ID: ${refundId}${amount ? ` for ₹${amount}` : ''}. Funds will reflect in customer's source account within 3–5 business days.`;

    await updateTicketInNeon(ticket.id, {
      status: 'RESOLVED',
      resolutionNotes,
    });

    if (ticket.orderId) {
      const refundedNow = Number(amount || remainingRefundable || maxRefundable || 0);
      const cumulativeRefund = priorRefunded + refundedNow;
      const isFullRefund =
        maxRefundable == null || cumulativeRefund >= Number(maxRefundable);
      const nextOrderStatus = isFullRefund ? 'REFUNDED' : 'PARTIALLY_REFUNDED';

      await saveOrderToNeon({
        id: ticket.orderId,
        status: nextOrderStatus,
        refundId,
        refundAmount: cumulativeRefund,
        refundStatus: 'processed',
        items: [],
      }).catch((err) => console.warn('[Admin Refund API] Failed to sync order refund status:', err));

      if (isFullRefund && existingOrder) {
        const orderItems = (existingOrder.items || []) as Array<{
          productId?: string;
          sku?: string;
          quantity?: number;
          units?: number;
        }>;
        if (orderItems.length > 0) {
          const canRestoreStock = await claimOrderStockRestored(existingOrder.id).catch(() => false);
          if (canRestoreStock) {
            await restoreProductStock(orderItems).catch(() => {});
          }
        }
        if (existingOrder.couponCode) {
          const canRestoreCoupon = await claimOrderCouponRestored(existingOrder.id).catch(() => false);
          if (canRestoreCoupon) {
            await decrementCouponUsageInNeon(existingOrder.couponCode).catch(() => {});
          }
        }
      }
    }

    // Add system message to conversation
    const systemMsg: TicketMessage = {
      id: `msg_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`,
      ticketId: ticket.id,
      senderType: 'SYSTEM',
      senderName: 'RAZORPAY GATEWAY DISPATCHER',
      message: `Refund of ${amount ? `₹${amount}` : 'full order amount'} initiated via Razorpay. Transaction Refund ID: ${refundId}.`,
      attachments: [],
      isInternal: false,
      createdAt: new Date().toISOString(),
    };
    await addTicketMessageInNeon(systemMsg);

    const refreshed = (await getTicketByIdFromNeon(ticket.id)) || ticket;
    sendTicketResolvedEmail({
      ticket: refreshed,
      resolutionNotes,
    }).catch(() => { });

    // Dispatch official Razorpay digital credit note & refund receipt
    sendRefundConfirmationEmail({
      to: ticket.customerEmail,
      customerName: ticket.customerName,
      orderId: ticket.orderId || ticket.ticketNumber,
      refundId,
      amount: amount || ticket.paymentDetails?.amount || 0,
      reason,
    }).catch((err) => {
      console.warn('[Admin Refund API] Refund confirmation email dispatch notice:', err);
    });

    return NextResponse.json({
      success: true,
      refundId,
      message: `Refund ${refundId} initiated successfully. Ticket marked as RESOLVED.`,
    });
  } catch (error: unknown) {
    console.error('[Admin Refund Action API] Error:', error);
    const errMessage = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json(
      { success: false, error: errMessage },
      { status: 500 }
    );
  }
}
