import { NextRequest, NextResponse } from 'next/server';
import { requestShiprocketPickup, getShiprocketOrderById } from '../../../../lib/shiprocket';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import { getOrderByIdFromNeon, saveOrderToNeon } from '../../../../lib/db/neon';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const { orderId, shipmentIds, force } = (await req.json()) as {
      orderId?: string;
      shipmentIds?: Array<number | string>;
      force?: boolean;
    };

    const order = orderId ? await getOrderByIdFromNeon(orderId) : null;

    // Prevent duplicate pickup requests when already scheduled (Audit Sec 8)
    if (order?.pickupStatus === 'SCHEDULED' && !force) {
      return NextResponse.json({
        success: true,
        alreadyScheduled: true,
        status: 'SCHEDULED',
        message: 'Courier pickup is already scheduled for this order.',
      });
    }

    if (order && !order.awbCode) {
      return NextResponse.json(
        { success: false, error: 'Assign an AWB courier before scheduling pickup.' },
        { status: 400 }
      );
    }

    let resolvedIds = (shipmentIds || []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    if (resolvedIds.length === 0 && order?.shipmentId) {
      const n = Number(order.shipmentId);
      if (Number.isFinite(n) && n > 0) resolvedIds = [n];
    }
    if (resolvedIds.length === 0 && order?.shiprocketOrderId) {
      const sr = await getShiprocketOrderById(order.shiprocketOrderId);
      if (sr.shipmentId) resolvedIds = [sr.shipmentId];
    }

    if (resolvedIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Valid numeric Shiprocket shipmentId is required to request pickup.' },
        { status: 400 }
      );
    }

    const result = await requestShiprocketPickup(resolvedIds);

    if (order) {
      await saveOrderToNeon({
        id: order.id,
        shipmentId: String(resolvedIds[0]),
        pickupStatus: result.success ? 'SCHEDULED' : 'FAILED',
        courierName: result.courierName || order.courierName,
        lastShippingError: result.success ? '' : result.error || 'Pickup request failed',
        trackingSyncedAt: new Date().toISOString(),
        status: order.status,
        items: [],
      }).catch(() => {});

      if (result.success) {
        recordShipmentEvent({
          orderId: order.id,
          awbCode: order.awbCode || '',
          shipmentId: String(resolvedIds[0]),
          status: order.status || 'CONFIRMED',
          eventType: 'PICKUP_SCHEDULED',
          details: result,
        });
      }
    }

    return NextResponse.json(result, { status: result.success ? 200 : 502 });
  } catch (error) {
    console.error('[Pickup API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error requesting pickup' },
      { status: 500 }
    );
  }
}
