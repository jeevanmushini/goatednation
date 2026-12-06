import { NextRequest, NextResponse } from 'next/server';
import {
  trackShipment,
  getShiprocketOrderById,
  findShiprocketOrderByChannelOrderId,
  isOrderTransitionAllowed,
  mapShiprocketStatus,
  normalizeShiprocketOrderStatus,
} from '../../../../lib/shiprocket';
import {
  getOrderByIdFromNeon,
  markOrderDelivered,
  saveOrderToNeon,
} from '../../../../lib/db/neon';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const rawId = searchParams.get('id') || searchParams.get('awb') || searchParams.get('orderId');
    const orderIdParam = searchParams.get('orderId');

    if (!rawId) {
      return NextResponse.json(
        { success: false, error: 'Tracking ID or AWB number is required' },
        { status: 400 }
      );
    }

    const cleanId = rawId.trim().replace(/^#/, '');
    const trackingInfo = await trackShipment(cleanId);
    if (trackingInfo.success) {
      const matchedOrder = await getOrderByIdFromNeon((orderIdParam || cleanId).trim().replace(/^#/, '')).catch(() => null);
      if (matchedOrder) {
        const normalized = normalizeShiprocketOrderStatus(trackingInfo.currentStatus);
        const canTransition = Boolean(
          normalized && isOrderTransitionAllowed(matchedOrder.status, normalized)
        );
        if (canTransition || (trackingInfo.awbCode && trackingInfo.awbCode !== matchedOrder.awbCode)) {
          const nextStatus = canTransition ? normalized! : matchedOrder.status;
          if (nextStatus === 'DELIVERED' && matchedOrder.status !== 'DELIVERED') {
            await markOrderDelivered(matchedOrder.id).catch(() => {});
          }
          await saveOrderToNeon({
            id: matchedOrder.id,
            awbCode: trackingInfo.awbCode || matchedOrder.awbCode,
            courierName: trackingInfo.courierName || matchedOrder.courierName,
            trackingSyncedAt: new Date().toISOString(),
            status: nextStatus,
            items: [],
          }).catch(() => {});
        }
      }
      return NextResponse.json(trackingInfo);
    }

    // Fallback to DB order & Shiprocket order lookup when courier scans are not yet generated
    const lookupIds = [orderIdParam?.trim().replace(/^#/, ''), cleanId];
    if (/^\d{5,8}$/.test(cleanId)) {
      lookupIds.push(`AS-${cleanId}`);
    }

    for (const candidate of lookupIds) {
      if (!candidate) continue;
      const order = await getOrderByIdFromNeon(candidate);
      if (!order) continue;

      let awbCode = order.awbCode || '';
      let courierName = order.courierName || 'Shiprocket Partner';
      let currentStatus = mapShiprocketStatus(order.status);
      const resolvedShiprocketOrderId = order.shiprocketOrderId || '';

      if (resolvedShiprocketOrderId) {
        let srOrder: {
          success: boolean;
          shiprocketOrderId?: string;
          shipmentId?: number;
          awbCode?: string;
          courierName?: string;
          status?: string;
        } = await getShiprocketOrderById(resolvedShiprocketOrderId);
        if (!srOrder.success) {
          srOrder = await findShiprocketOrderByChannelOrderId(order.id);
        }
        if (srOrder.success) {
          if (srOrder.awbCode) awbCode = srOrder.awbCode;
          if (srOrder.courierName) courierName = srOrder.courierName;
          if (srOrder.status) {
            const srUpper = srOrder.status.toUpperCase();
            if (!srUpper.includes('NEW') && !srUpper.includes('PENDING')) {
              currentStatus = mapShiprocketStatus(srOrder.status);
            }
          }
          const normalized = srOrder.status
            ? normalizeShiprocketOrderStatus(srOrder.status)
            : null;
          const canTransition = Boolean(normalized && isOrderTransitionAllowed(order.status, normalized));
          const nextStatus = canTransition ? normalized! : order.status;
          if (
            canTransition ||
            (srOrder.awbCode && srOrder.awbCode !== order.awbCode) ||
            (srOrder.courierName && srOrder.courierName !== order.courierName)
          ) {
            if (nextStatus === 'DELIVERED' && order.status !== 'DELIVERED') {
              await markOrderDelivered(order.id).catch(() => {});
            }
            await saveOrderToNeon({
              id: order.id,
              shiprocketOrderId: srOrder.shiprocketOrderId || order.shiprocketOrderId,
              awbCode: srOrder.awbCode || order.awbCode,
              status: nextStatus,
              items: [],
            }).catch(() => { });
          }
        }
      }

      // If Shiprocket assigned a fresh AWB just now, try live scan lookup once more
      if (awbCode && awbCode !== cleanId && !awbCode.startsWith('SR')) {
        const liveByAwb = await trackShipment(awbCode);
        if (liveByAwb.success) {
          return NextResponse.json({ ...liveByAwb, orderId: order.id });
        }
      }

      const addr = (order.shippingAddress || {}) as Record<string, string>;
      const destinationParts = [addr.city, addr.state, addr.pincode].filter(Boolean);
      const statusUpper = (order.status || 'CONFIRMED').toUpperCase();
      if (statusUpper.includes('DELIVERED')) currentStatus = 'DELIVERED';
      else if (statusUpper.includes('OUT')) currentStatus = 'OUT_FOR_DELIVERY';
      else if (statusUpper.includes('TRANSIT') || statusUpper.includes('SHIPPED')) currentStatus = 'IN_TRANSIT';
      else if (statusUpper.includes('MANIFEST') || statusUpper.includes('PACK') || (awbCode && !awbCode.startsWith('SR'))) {
        currentStatus = 'MANIFESTED';
      } else {
        currentStatus = 'ORDER_PLACED';
      }

      const createdFormatted = new Date(order.createdAt || Date.now()).toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      return NextResponse.json({
        success: true,
        awbCode: awbCode || 'Pending Assignment',
        orderId: order.id,
        courierName,
        currentStatus,
        estimatedDelivery: '3 - 5 Business Days',
        origin: 'GOATED NATION Warehouse, Bangalore 560054',
        destination: destinationParts.length ? destinationParts.join(', ') : 'Customer Address',
        scans: [
          ...(awbCode && !awbCode.startsWith('SR')
            ? [
              {
                date: createdFormatted,
                status: 'MANIFESTED',
                activity: `Courier Waybill (${awbCode}) assigned — awaiting first hub scan`,
                location: 'Bangalore 560054 Hub',
              },
            ]
            : []),
          {
            date: createdFormatted,
            status: 'ORDER_PLACED',
            activity: `Order #${order.id} confirmed (${addr.paymentMethod || 'Prepaid'})`,
            location: 'GOATED NATION Fulfillment Center',
          },
        ],
        isLive: Boolean(order.shiprocketOrderId && !String(order.shiprocketOrderId).match(/^\d{8}$/)),
        source: 'Shiprocket & Order Ledger',
      });
    }

    return NextResponse.json(trackingInfo);
  } catch (error) {
    console.error('Shipment tracking error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to retrieve tracking info' },
      { status: 500 }
    );
  }
}
