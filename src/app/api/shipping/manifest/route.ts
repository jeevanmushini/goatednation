import { NextRequest, NextResponse } from 'next/server';
import {
  generateManifest,
  printShiprocketManifest,
  getShiprocketOrderById,
} from '../../../../lib/shiprocket';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import { getOrderByIdFromNeon, saveOrderToNeon } from '../../../../lib/db/neon';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const body = await req.json();
    const { orderId, shipmentIds } = body as {
      orderId?: string;
      shipmentIds?: Array<number | string>;
    };

    let resolvedShipmentIds = (shipmentIds || []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    const resolvedOrder = orderId ? await getOrderByIdFromNeon(orderId) : null;

    if (resolvedShipmentIds.length === 0 && resolvedOrder?.shipmentId) {
      const n = Number(resolvedOrder.shipmentId);
      if (Number.isFinite(n) && n > 0) resolvedShipmentIds = [n];
    }

    if (resolvedShipmentIds.length === 0 && resolvedOrder?.shiprocketOrderId) {
      const sr = await getShiprocketOrderById(resolvedOrder.shiprocketOrderId);
      if (sr.shipmentId) {
        resolvedShipmentIds = [sr.shipmentId];
      }
    }

    if (resolvedShipmentIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Valid numeric Shiprocket shipmentId is required to generate manifest.' },
        { status: 400 }
      );
    }

    let result = await generateManifest(resolvedShipmentIds);

    // If generate succeeded without URL and we know shiprocketOrderId, try print endpoint
    if (result.success && !result.manifestUrl && resolvedOrder?.shiprocketOrderId) {
      const srOrderNum = Number(resolvedOrder.shiprocketOrderId);
      if (Number.isFinite(srOrderNum) && srOrderNum > 0) {
        const printed = await printShiprocketManifest([srOrderNum]);
        if (printed.success && printed.manifestUrl) {
          result = { ...result, manifestUrl: printed.manifestUrl };
        }
      }
    }

    if (resolvedOrder) {
      await saveOrderToNeon({
        id: resolvedOrder.id,
        shipmentId: String(resolvedShipmentIds[0]),
        manifestUrl: result.manifestUrl || resolvedOrder.manifestUrl,
        lastShippingError: result.success ? '' : result.error || 'Manifest generation failed',
        trackingSyncedAt: new Date().toISOString(),
        status: resolvedOrder.status,
        items: [],
      }).catch(() => {});

      if (result.success) {
        recordShipmentEvent({
          orderId: resolvedOrder.id,
          awbCode: resolvedOrder.awbCode || '',
          shipmentId: String(resolvedShipmentIds[0]),
          status: resolvedOrder.status || 'CONFIRMED',
          eventType: 'MANIFEST_GENERATED',
          details: result,
        });
      }
    }

    return NextResponse.json(result, { status: result.success ? 200 : 502 });
  } catch (error) {
    console.error('[Manifest API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error generating manifest' },
      { status: 500 }
    );
  }
}
