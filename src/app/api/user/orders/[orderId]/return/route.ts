import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/adminAuth';
import {
  getOrderByIdFromNeon,
  updateOrderStatusInNeon,
  claimOrderReturnRequested,
  createTicketInNeon,
} from '@/lib/db/neon';
import { createShiprocketReturnOrder } from '@/lib/shiprocket';
import { sendTicketCreatedEmail } from '@/lib/email/mailer';
import { recordShipmentEvent } from '@/lib/shippingLedger';
import { Ticket } from '@/types/ticket';

const RETURN_WINDOW_DAYS = 7;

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
        { success: false, error: 'You are not authorized to return this order.' },
        { status: 403 }
      );
    }

    const statusUpper = (order.status || '').toUpperCase();
    if (statusUpper === 'RETURN_REQUESTED') {
      return NextResponse.json(
        { success: false, error: 'A return or exchange request is already active for this order.' },
        { status: 400 }
      );
    }
    if (statusUpper === 'CANCELLED' || statusUpper === 'REFUNDED') {
      return NextResponse.json(
        { success: false, error: 'Cancelled or refunded orders cannot be returned.' },
        { status: 400 }
      );
    }
    if (statusUpper !== 'DELIVERED') {
      return NextResponse.json(
        {
          success: false,
          error:
            'Returns are available once the order is delivered. If you have not received it yet, you can cancel the order instead.',
        },
        { status: 400 }
      );
    }

    const claimedReturn = await claimOrderReturnRequested(order.id);
    if (!claimedReturn) {
      return NextResponse.json(
        { success: false, error: 'A return or exchange request is already active for this order.' },
        { status: 409 }
      );
    }

    // Enforce 7-day return window from delivery timestamp (fallback to order date)
    const referenceDateStr = order.deliveredAt || order.createdAt;
    if (referenceDateStr) {
      const daysSinceDelivery =
        (Date.now() - new Date(referenceDateStr).getTime()) / (1000 * 60 * 60 * 24);
      if (daysSinceDelivery > RETURN_WINDOW_DAYS) {
        return NextResponse.json(
          {
            success: false,
            error: `The ${RETURN_WINDOW_DAYS}-day return & exchange window has closed for this order. Contact support for manufacturing defect exceptions.`,
          },
          { status: 400 }
        );
      }
    }

    const body = await req.json();
    const type: 'REFUND' | 'EXCHANGE' = body.type === 'EXCHANGE' ? 'EXCHANGE' : 'REFUND';
    const reason = String(body.reason || '').trim();
    const desiredSize = body.desiredSize ? String(body.desiredSize).trim() : undefined;
    const upiId = body.upiId ? String(body.upiId).trim() : undefined;
    const comments = body.comments ? String(body.comments).trim() : '';

    if (!reason) {
      return NextResponse.json(
        { success: false, error: 'Please select a reason for your return or exchange.' },
        { status: 400 }
      );
    }
    if (!body.tagsIntact) {
      return NextResponse.json(
        {
          success: false,
          error: 'Please confirm that items are unworn, unwashed, and have original tags attached.',
        },
        { status: 400 }
      );
    }

    const addr = (order.shippingAddress || {}) as Record<string, string>;
    const items = (order.items || []) as Array<Record<string, unknown>>;

    // Book Shiprocket reverse pickup
    const returnRes = await createShiprocketReturnOrder({
      orderId: order.id,
      customerName: addr.customerName || addr.name || auth.payload.name || 'Customer',
      phone: addr.phone || '9999999999',
      address: addr.address || 'Registered Delivery Address',
      city: addr.city || 'Bengaluru',
      state: addr.state || 'Karnataka',
      pincode: addr.pincode || '560054',
      items: items.map((i) => ({
        name: String(i.name || i.title || 'Apparel Item'),
        sku: String(i.sku || i.productId || 'GN-RETURN'),
        units: Number(i.units || i.quantity || 1),
        sellingPrice: Number(i.sellingPrice || i.price || 999),
      })),
    });

    if (!returnRes.success) {
      await updateOrderStatusInNeon(order.id, 'DELIVERED').catch(() => {});
      return NextResponse.json(
        {
          success: false,
          error: returnRes.error || 'Could not schedule reverse pickup with courier.',
        },
        { status: 502 }
      );
    }

    const returnAwb = returnRes.awbCode || 'RET-PENDING';

    recordShipmentEvent({
      orderId: order.id,
      awbCode: returnAwb,
      shipmentId: String(returnRes.returnOrderId || ''),
      status: 'RETURN_REQUESTED',
      eventType: type === 'EXCHANGE' ? 'EXCHANGE_BOOKED' : 'RETURN_BOOKED',
      details: { reason, type, desiredSize, upiId, courier: returnRes.courierName },
    });

    // Create linked return ticket for admin QC & refund tracking
    const firstItem = items[0] || {};
    const ticket: Ticket = {
      id: `tick_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`,
      ticketNumber: `#GN-TK-${Date.now().toString(36).slice(-4).toUpperCase()}${Math.floor(10 + Math.random() * 90)}`,
      customerName: addr.customerName || addr.name || auth.payload.name || 'Customer',
      customerEmail: order.userEmail || callerEmail,
      customerPhone: addr.phone || undefined,
      orderId: order.id,
      category: type === 'EXCHANGE' ? 'SIZE_EXCHANGE' : 'RETURN_REFUND',
      priority: 'HIGH',
      status: 'IN_PROGRESS',
      subject:
        type === 'EXCHANGE'
          ? `Size Exchange Request (${desiredSize || 'Alternate Size'}) - #${order.id}`
          : `Return & Refund Request - #${order.id}`,
      initialMessage: [
        `Type: ${type === 'EXCHANGE' ? `Size Exchange (to ${desiredSize || 'N/A'})` : 'Return for Refund'}`,
        `Reason: ${reason}`,
        upiId ? `COD Refund UPI ID: ${upiId}` : null,
        `Reverse Pickup Courier: ${returnRes.courierName || 'Shiprocket Returns'} (AWB: ${returnAwb})`,
        comments ? `Customer Notes: ${comments}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      attachments: [],
      telemetry: {},
      exchangeDetails:
        type === 'EXCHANGE'
          ? {
              selectedItemTitle: String(firstItem.name || firstItem.title || ''),
              currentSize: String(firstItem.size || ''),
              desiredSize,
              unwornTagsVerified: true,
            }
          : {},
      paymentDetails: {
        paymentId: order.razorpayPaymentId,
        amount: order.totalAmount,
        utrNumber: upiId,
        paymentMethod: order.razorpayPaymentId ? 'PREPAID' : 'COD',
      },
      shiprocketAwb: returnAwb,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    await createTicketInNeon(ticket);
    await sendTicketCreatedEmail(ticket).catch(() => {});

    return NextResponse.json({
      success: true,
      status: 'RETURN_REQUESTED',
      returnAwb,
      courierName: returnRes.courierName,
      ticketNumber: ticket.ticketNumber,
      message:
        type === 'EXCHANGE'
          ? `Exchange pickup scheduled (${returnAwb}). Your replacement size will ship once pickup is verified.`
          : `Return pickup scheduled (${returnAwb}). ${
              order.razorpayPaymentId
                ? 'Refund will be processed to your original payment method within 3–5 business days after pickup inspection.'
                : 'Your refund will be transferred via UPI/Bank within 2–3 business days after pickup inspection.'
            }`,
    });
  } catch (error) {
    console.error('[Customer Return Order API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to submit return request.' },
      { status: 500 }
    );
  }
}
