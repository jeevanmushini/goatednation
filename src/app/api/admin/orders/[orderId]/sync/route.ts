import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/adminAuth';
import { getOrderByIdFromNeon, saveOrderToNeon, markOrderDelivered } from '@/lib/db/neon';
import {
  createShiprocketOrder,
  checkPincodeServiceability,
  assignAWB,
  getShiprocketOrderById,
  findShiprocketOrderByChannelOrderId,
  isOrderTransitionAllowed,
  normalizeShiprocketOrderStatus,
  isCodOrder,
} from '@/lib/shiprocket';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ orderId: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const { orderId } = await context.params;
    const order = await getOrderByIdFromNeon(orderId);
    if (!order) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 });
    }

    const addr = (order.shippingAddress || {}) as Record<string, string>;
    const items = (order.items || []) as Array<Record<string, unknown>>;
    const orderIsCod = isCodOrder(order);

    // If order already exists in Shiprocket, refresh its live AWB / status instead of duplicating it
    if (order.shiprocketOrderId) {
      const existingSr = await getShiprocketOrderById(order.shiprocketOrderId);
      let awbCode = existingSr.awbCode || order.awbCode || '';
      let courierName = existingSr.courierName || order.courierName || '';
      const resolvedShipmentId = existingSr.shipmentId ? String(existingSr.shipmentId) : order.shipmentId;

      if (!awbCode && existingSr.shipmentId && addr.pincode) {
        const isCod = orderIsCod ? 1 : 0;
        const svc = await checkPincodeServiceability(addr.pincode, undefined, isCod);
        const picked =
          svc.availableCouriers?.find((c) => !isCod || c.codAvailable) || svc.recommendedCourier;
        const courierId = picked?.courierCompanyId;
        if (courierId) {
          const awbRes = await assignAWB(existingSr.shipmentId, courierId);
          if (awbRes.success && awbRes.awbCode) {
            awbCode = awbRes.awbCode;
            courierName = awbRes.courierName || picked?.courierName || courierName;
          }
        }
      }

      let updatedStatus = order.status;
      if (existingSr.status) {
        const normalized = normalizeShiprocketOrderStatus(existingSr.status);
        if (normalized && isOrderTransitionAllowed(order.status, normalized)) {
          updatedStatus = normalized;
        }
      }

      if (updatedStatus === 'DELIVERED' && order.status !== 'DELIVERED') {
        await markOrderDelivered(order.id).catch(() => { });
      }

      await saveOrderToNeon({
        id: order.id,
        shipmentId: resolvedShipmentId,
        awbCode: awbCode || order.awbCode,
        courierName: courierName || order.courierName,
        trackingSyncedAt: new Date().toISOString(),
        lastShippingError: '',
        status: updatedStatus,
        items: [],
      });

      return NextResponse.json({
        success: true,
        shiprocketOrderId: order.shiprocketOrderId,
        shipmentId: resolvedShipmentId,
        courierName,
        awbCode,
        status: updatedStatus,
      });
    }

    const upperStatus = (order.status || 'PENDING').toUpperCase();
    if (
      ['CANCELLED', 'REFUNDED', 'DELIVERED', 'RETURN_REQUESTED', 'RTO', 'CANCELLING', 'REFUND_INITIATED'].includes(
        upperStatus
      )
    ) {
      return NextResponse.json(
        { success: false, error: `Cannot book a new Shiprocket shipment for an order in ${order.status} state.` },
        { status: 400 }
      );
    }

    if (
      addr.paymentMethod !== 'COD' &&
      (upperStatus === 'PENDING' || upperStatus === 'PAYMENT_FAILED')
    ) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot book Prepaid shipment while order status is ${upperStatus}.`,
        },
        { status: 400 }
      );
    }

    if (!addr.pincode || items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Order is missing shipping address or items required for Shiprocket sync.' },
        { status: 400 }
      );
    }

    const shippingFee = Number(order.shippingCharge || 0);
    const shiprocketOrder = await createShiprocketOrder({
      orderId: order.id,
      orderDate: order.createdAt || new Date().toISOString(),
      customerName: addr.customerName || addr.name || 'Collector',
      email: order.userEmail || '',
      phone: addr.phone || '',
      address: addr.address || '',
      city: addr.city || '',
      state: addr.state || '',
      pincode: addr.pincode || '',
      paymentMethod: orderIsCod ? 'COD' : 'Prepaid',
      subtotal: Math.max(1, Number(order.totalAmount || 0) + Number(order.discountAmount || 0) - shippingFee),
      shippingCharge: shippingFee,
      discount: Number(order.discountAmount || 0),
      couponCode: order.couponCode,
      items: items.map((i) => ({
        name: String(i.name || i.title || 'Syndicate Garment'),
        sku: String(i.sku || i.productId || 'GN-SKU'),
        units: Number(i.units || i.quantity || 1),
        sellingPrice: Number(i.sellingPrice || i.price || 0),
      })),
    });

    if (!shiprocketOrder.success) {
      await saveOrderToNeon({
        id: order.id,
        lastShippingError: shiprocketOrder.error || 'Shiprocket sync failed',
        trackingSyncedAt: new Date().toISOString(),
        status: order.status,
        items: [],
      }).catch(() => { });
      return NextResponse.json(
        { success: false, error: shiprocketOrder.error || 'Shiprocket sync failed' },
        { status: 502 }
      );
    }

    let awbCode = shiprocketOrder.awbCode || order.awbCode || '';
    let courierName = shiprocketOrder.courierName || order.courierName || '';
    if (!awbCode && shiprocketOrder.shipmentId) {
      const isCod = orderIsCod ? 1 : 0;
      const svc = await checkPincodeServiceability(addr.pincode, undefined, isCod);
      const picked =
        svc.availableCouriers?.find((c) => !isCod || c.codAvailable) || svc.recommendedCourier;
      const courierId = picked?.courierCompanyId;
      if (courierId) {
        const awbRes = await assignAWB(shiprocketOrder.shipmentId, courierId);
        if (awbRes.success && awbRes.awbCode) {
          awbCode = awbRes.awbCode;
          courierName = awbRes.courierName || picked?.courierName || courierName;
        }
      }
    }

    await saveOrderToNeon({
      id: order.id,
      userEmail: order.userEmail,
      shiprocketOrderId: shiprocketOrder.orderId ? String(shiprocketOrder.orderId) : order.shiprocketOrderId,
      shipmentId: shiprocketOrder.shipmentId ? String(shiprocketOrder.shipmentId) : order.shipmentId,
      awbCode: awbCode || undefined,
      courierName: courierName || undefined,
      labelUrl: shiprocketOrder.labelUrl || order.labelUrl,
      packageWeight: shiprocketOrder.packageWeight || order.packageWeight,
      trackingSyncedAt: new Date().toISOString(),
      lastShippingError: '',
      status: order.status === 'PENDING' ? 'CONFIRMED' : order.status || 'CONFIRMED',
      items,
      shippingAddress: addr,
      totalAmount: order.totalAmount,
      discountAmount: order.discountAmount,
      couponCode: order.couponCode,
    });

    return NextResponse.json({
      success: true,
      shiprocketOrderId: shiprocketOrder.orderId,
      shipmentId: shiprocketOrder.shipmentId,
      courierName,
      awbCode,
    });
  } catch (error) {
    console.error('[Admin Orders Sync API] Error:', error);
    return NextResponse.json({ success: false, error: 'Failed to sync order with Shiprocket' }, { status: 500 });
  }
}
