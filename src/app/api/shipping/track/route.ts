import { NextRequest, NextResponse } from 'next/server';
import {
  trackShipment,
  getShiprocketOrderById,
  findShiprocketOrderByChannelOrderId,
  mapShiprocketStatus,
  normalizeShiprocketOrderStatus,
} from '../../../../lib/shiprocket';
import { getOrderByIdFromNeon, saveOrderToNeon } from '../../../../lib/db/neon';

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
      let resolvedShiprocketOrderId = order.shiprocketOrderId || '';
      let resolvedStatusSource = order.status || 'CONFIRMED';

      if (resolvedShiprocketOrderId) {
        const srOrder = await getShiprocketOrderById(resolvedShiprocketOrderId);
        if (srOrder.success) {
          if (srOrder.awbCode) awbCode = srOrder.awbCode;
          if (srOrder.courierName) courierName = srOrder.courierName;
          if (srOrder.status) {
            const srUpper = srOrder.status.toUpperCase();
            if (!srUpper.includes('NEW') && !srUpper.includes('PENDING')) {
              resolvedStatusSource = srOrder.status;
            }
          }
          if (srOrder.awbCode && srOrder.awbCode !== order.awbCode) {
            await saveOrderToNeon({
              id: order.id,
              awbCode: srOrder.awbCode,
              courierName: srOrder.courierName || order.courierName,
              shipmentId: srOrder.shipmentId ? String(srOrder.shipmentId) : order.shipmentId,
              trackingSyncedAt: new Date().toISOString(),
              items: [],
            }).catch(() => {});
          }
        }
      } else {
        // Auto-discover Shiprocket order if it was booked under channel_order_id
        const found = await findShiprocketOrderByChannelOrderId(order.id);
        if (found.success && found.shiprocketOrderId) {
          resolvedShiprocketOrderId = found.shiprocketOrderId;
          if (found.awbCode) awbCode = found.awbCode;
          if (found.courierName) courierName = found.courierName;
          if (found.status && !found.status.toUpperCase().includes('NEW')) {
            resolvedStatusSource = found.status;
          }
          const normalized = found.status ? normalizeShiprocketOrderStatus(found.status) : null;
          await saveOrderToNeon({
            id: order.id,
            shiprocketOrderId: found.shiprocketOrderId,
            shipmentId: found.shipmentId ? String(found.shipmentId) : order.shipmentId,
            awbCode: found.awbCode || order.awbCode,
            courierName: found.courierName || order.courierName,
            trackingSyncedAt: new Date().toISOString(),
            status: normalized || order.status || 'CONFIRMED',
            items: [],
          }).catch(() => {});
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
      const statusUpper = (resolvedStatusSource || 'CONFIRMED').toUpperCase();
      let currentStatus = mapShiprocketStatus(resolvedStatusSource);
      if (statusUpper.includes('CANCEL')) currentStatus = 'CANCELLED';
      else if (statusUpper.includes('RTO')) currentStatus = 'RTO';
      else if (statusUpper.includes('UNDELIVERED') || statusUpper.includes('NDR')) currentStatus = 'NDR';
      else if (statusUpper.includes('DELIVERED')) currentStatus = 'DELIVERED';
      else if (statusUpper.includes('OUT')) currentStatus = 'OUT_FOR_DELIVERY';
      else if (statusUpper.includes('TRANSIT') || statusUpper.includes('SHIPPED') || statusUpper.includes('PICKED')) currentStatus = 'IN_TRANSIT';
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
        isLive: Boolean(resolvedShiprocketOrderId && !String(resolvedShiprocketOrderId).match(/^\d{8}$/)),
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
