import { NextRequest, NextResponse } from 'next/server';
import {
  assignAWB,
  checkPincodeServiceability,
  getPickupPincode,
  getShiprocketOrderById,
} from '../../../../lib/shiprocket';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import { getOrderByIdFromNeon, saveOrderToNeon } from '../../../../lib/db/neon';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const { orderId, shipmentId, courierCompanyId, courierName } = (await req.json()) as {
      orderId?: string;
      shipmentId?: number | string;
      courierCompanyId?: number;
      courierName?: string;
    };

    if (!orderId) {
      return NextResponse.json({ success: false, error: 'orderId is required' }, { status: 400 });
    }

    const order = await getOrderByIdFromNeon(orderId);
    if (!order) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }

    if (order.awbCode) {
      return NextResponse.json({
        success: true,
        awbCode: order.awbCode,
        courierName: order.courierName || courierName || 'Shiprocket Partner',
        alreadyAssigned: true,
      });
    }

    let resolvedShipmentId = shipmentId ? Number(shipmentId) : Number(order.shipmentId || 0);
    if (order.shiprocketOrderId) {
      const sr = await getShiprocketOrderById(order.shiprocketOrderId);
      if (sr.success) {
        if (sr.shipmentId && (!resolvedShipmentId || !Number.isFinite(resolvedShipmentId))) {
          resolvedShipmentId = sr.shipmentId;
        }
        if (sr.status && sr.status.toUpperCase().includes('CANCEL')) {
          await saveOrderToNeon({
            id: order.id,
            shipmentId: sr.shipmentId ? String(sr.shipmentId) : order.shipmentId,
            status: 'CANCELLED',
            trackingSyncedAt: new Date().toISOString(),
            lastShippingError: `Order #${order.shiprocketOrderId} is CANCELED in Shiprocket`,
            items: [],
          }).catch(() => {});
          return NextResponse.json(
            {
              success: false,
              syncedStatus: 'CANCELLED',
              error: `Shiprocket order #${order.shiprocketOrderId} is already CANCELED in Shiprocket. Order status has been synced to CANCELLED.`,
            },
            { status: 409 }
          );
        }
        if (sr.awbCode) {
          await saveOrderToNeon({
            id: order.id,
            shipmentId: sr.shipmentId ? String(sr.shipmentId) : order.shipmentId,
            awbCode: sr.awbCode,
            courierName: sr.courierName || order.courierName,
            trackingSyncedAt: new Date().toISOString(),
            lastShippingError: '',
            status: order.status === 'PENDING' ? 'CONFIRMED' : order.status || 'CONFIRMED',
            items: [],
          }).catch(() => {});
          return NextResponse.json({
            success: true,
            awbCode: sr.awbCode,
            courierName: sr.courierName || 'Shiprocket Partner',
            alreadyAssigned: true,
          });
        }
      }
    }

    if (!resolvedShipmentId || !Number.isFinite(resolvedShipmentId)) {
      return NextResponse.json(
        { success: false, error: 'Order must have a Shiprocket shipmentId before assigning AWB.' },
        { status: 400 }
      );
    }

    const addr = (order.shippingAddress || {}) as Record<string, string>;
    let chosenCourierId = courierCompanyId ? Number(courierCompanyId) : 0;
    let chosenCourierName = courierName || '';

    if (!chosenCourierId) {
      if (!addr.pincode) {
        return NextResponse.json(
          { success: false, error: 'Order pincode required for auto courier selection.' },
          { status: 400 }
        );
      }
      const isCod = (addr.paymentMethod || '').toUpperCase() === 'COD' ? 1 : 0;
      const svc = await checkPincodeServiceability(
        addr.pincode,
        getPickupPincode(),
        isCod,
        String(order.packageWeight || 0.5)
      );
      const picked =
        svc.availableCouriers?.find((c) => !isCod || c.codAvailable) || svc.recommendedCourier;
      if (!picked?.courierCompanyId) {
        return NextResponse.json(
          { success: false, error: svc.error || 'No serviceable courier available for this pincode.' },
          { status: 502 }
        );
      }
      chosenCourierId = picked.courierCompanyId;
      chosenCourierName = picked.courierName;
    }

    const awbRes = await assignAWB(resolvedShipmentId, chosenCourierId);
    if (!awbRes.success || !awbRes.awbCode) {
      await saveOrderToNeon({
        id: order.id,
        shipmentId: String(resolvedShipmentId),
        lastShippingError: awbRes.error || 'AWB assignment rejected',
        trackingSyncedAt: new Date().toISOString(),
        status: order.status,
        items: [],
      }).catch(() => {});
      return NextResponse.json(
        { success: false, error: awbRes.error || 'Failed to assign AWB' },
        { status: 502 }
      );
    }

    const finalCourier = awbRes.courierName || chosenCourierName || 'Shiprocket Partner';
    await saveOrderToNeon({
      id: order.id,
      shipmentId: String(resolvedShipmentId),
      awbCode: awbRes.awbCode,
      courierName: finalCourier,
      lastShippingError: '',
      trackingSyncedAt: new Date().toISOString(),
      status: order.status === 'PENDING' ? 'CONFIRMED' : order.status || 'CONFIRMED',
      items: [],
    }).catch(() => {});

    recordShipmentEvent({
      orderId: order.id,
      awbCode: awbRes.awbCode,
      shipmentId: String(resolvedShipmentId),
      status: order.status || 'CONFIRMED',
      eventType: 'AWB_ASSIGNED',
      details: { courierCompanyId: chosenCourierId, courierName: finalCourier, awbCode: awbRes.awbCode },
    });

    return NextResponse.json({
      success: true,
      awbCode: awbRes.awbCode,
      courierName: finalCourier,
      shipmentId: resolvedShipmentId,
    });
  } catch (error) {
    console.error('[Assign AWB API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to assign courier AWB' },
      { status: 500 }
    );
  }
}
