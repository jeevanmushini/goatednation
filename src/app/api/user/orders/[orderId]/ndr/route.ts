import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/adminAuth';
import { getOrderByIdFromNeon } from '@/lib/db/neon';
import { retryNDRDelivery } from '@/lib/shiprocket';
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
      return NextResponse.json({ success: false, error: 'Order not found.' }, { status: 404 });
    }

    const callerEmail = auth.payload.email.toLowerCase().trim();
    const ownerEmail = (order.userEmail || '').toLowerCase().trim();
    if (auth.payload.role !== 'ADMIN' && ownerEmail !== callerEmail) {
      return NextResponse.json(
        { success: false, error: 'You are not authorized to update this order.' },
        { status: 403 }
      );
    }

    const stUpper = String(order.status || '').toUpperCase();
    if (stUpper !== 'NDR' && stUpper !== 'UNDELIVERED') {
      return NextResponse.json(
        { success: false, error: 'Re-attempt scheduling is only available for orders in NDR or UNDELIVERED state.' },
        { status: 400 }
      );
    }

    if (!order.awbCode) {
      return NextResponse.json(
        { success: false, error: 'No AWB code is assigned to this shipment.' },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const action = body.action === 'return' ? 'return' : 'reattempt';
    const rescheduledDate = body.rescheduledDate ? String(body.rescheduledDate).trim() : undefined;
    const phone = body.phone ? String(body.phone).trim() : undefined;
    const instructions = body.instructions ? String(body.instructions).trim() : undefined;

    const result = await retryNDRDelivery(order.awbCode, action, rescheduledDate);
    if (!result.success) {
      return NextResponse.json(
        { success: false, error: result.error || 'Failed to schedule NDR re-attempt.' },
        { status: 400 }
      );
    }

    recordShipmentEvent({
      orderId: order.id,
      awbCode: order.awbCode,
      shipmentId: order.shipmentId || '',
      status: 'NDR',
      eventType: `CUSTOMER_NDR_${action.toUpperCase()}`,
      details: { rescheduledDate, phone, instructions, requestedBy: callerEmail },
    });

    return NextResponse.json({
      success: true,
      message: result.message || 'Delivery re-attempt requested with courier.',
    });
  } catch (error) {
    console.error('[Customer NDR API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to process NDR request.' },
      { status: 500 }
    );
  }
}
