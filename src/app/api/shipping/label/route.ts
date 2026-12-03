import { NextRequest, NextResponse } from 'next/server';
import { getShippingLabel, getShiprocketOrderById } from '../../../../lib/shiprocket';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import { getOrderByIdFromNeon, saveOrderToNeon } from '../../../../lib/db/neon';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const { orderId, shipmentIds } = (await req.json()) as {
      orderId?: string;
      shipmentIds?: Array<number | string>;
    };

    let resolvedIds = (shipmentIds || []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    const order = orderId ? await getOrderByIdFromNeon(orderId) : null;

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
        { success: false, error: 'Valid numeric Shiprocket shipmentId is required to generate shipping label.' },
        { status: 400 }
      );
    }

    const result = await getShippingLabel(resolvedIds);

    if (order) {
      await saveOrderToNeon({
        id: order.id,
        shipmentId: String(resolvedIds[0]),
        labelUrl: result.labelUrl || order.labelUrl,
        lastShippingError: result.success ? '' : result.error || 'Label generation failed',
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
          eventType: 'LABEL_GENERATED',
          details: result,
        });
      }
    }

    return NextResponse.json(result, { status: result.success ? 200 : 502 });
  } catch (error) {
    console.error('[Label API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error generating shipping label' },
      { status: 500 }
    );
  }
}
