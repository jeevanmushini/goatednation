import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/adminAuth';
import { getAllOrdersFromNeon, saveOrderToNeon } from '@/lib/db/neon';
import {
  createShiprocketOrder,
  findShiprocketOrderByChannelOrderId,
  normalizeShiprocketOrderStatus,
} from '@/lib/shiprocket';
import { recordShipmentEvent } from '@/lib/shippingLedger';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const { orders } = await getAllOrdersFromNeon({ page: 1, limit: 100 });
    const unbooked = orders.filter(
      (o) =>
        !o.shiprocketOrderId &&
        !['CANCELLED', 'REFUNDED', 'DELIVERED', 'RTO', 'PAYMENT_FAILED'].includes(
          String(o.status || '').toUpperCase()
        )
    );

    let synced = 0;
    let booked = 0;
    let failed = 0;
    const errors: Array<{ orderId: string; error: string }> = [];

    for (const order of unbooked) {
      // 1. Check if already in Shiprocket by channel_order_id
      const existingSr = await findShiprocketOrderByChannelOrderId(order.id);
      if (existingSr.success && existingSr.shiprocketOrderId) {
        const normalized = existingSr.status
          ? normalizeShiprocketOrderStatus(existingSr.status)
          : null;
        await saveOrderToNeon({
          id: order.id,
          shiprocketOrderId: existingSr.shiprocketOrderId,
          shipmentId: existingSr.shipmentId ? String(existingSr.shipmentId) : order.shipmentId,
          awbCode: existingSr.awbCode || order.awbCode,
          courierName: existingSr.courierName || order.courierName,
          trackingSyncedAt: new Date().toISOString(),
          lastShippingError: '',
          status: normalized || (order.status === 'PENDING' ? 'CONFIRMED' : order.status || 'CONFIRMED'),
          items: [],
        }).catch(() => {});
        synced++;
        continue;
      }

      // 2. Book only if PAID/CONFIRMED (never book unpaid Razorpay PENDING orders)
      const st = String(order.status || '').toUpperCase();
      if (st !== 'PAID' && st !== 'CONFIRMED') continue;

      const addr = (order.shippingAddress || {}) as Record<string, string>;
      const itemsList = (order.items || []) as Array<Record<string, unknown>>;
      if (!addr.pincode || itemsList.length === 0) {
        failed++;
        errors.push({ orderId: order.id, error: 'Missing shipping address or items' });
        continue;
      }

      const mappedItems = itemsList.map((i) => ({
        name: String(i.name || i.title || 'Syndicate Garment'),
        sku: String(i.sku || i.productId || 'GN-SKU'),
        units: Math.max(1, Number(i.units || i.quantity || 1)),
        sellingPrice: Math.max(1, Number(i.sellingPrice || i.price || 1)),
      }));
      const itemsSubtotal = Math.max(
        1,
        mappedItems.reduce((s, it) => s + it.sellingPrice * it.units, 0)
      );
      const shippingFee = Number(order.shippingCharge || 0);
      const effectiveDiscount = Math.max(
        Number(order.discountAmount || 0),
        Math.max(0, itemsSubtotal + shippingFee - Number(order.totalAmount || 0))
      );

      const sr = await createShiprocketOrder({
        orderId: order.id,
        orderDate: order.createdAt || new Date().toISOString(),
        customerName: addr.customerName || addr.name || 'Collector',
        email: order.userEmail || '',
        phone: addr.phone || '',
        address: addr.address || '',
        city: addr.city || '',
        state: addr.state || '',
        pincode: addr.pincode,
        paymentMethod: String(addr.paymentMethod || '').toUpperCase() === 'COD' ? 'COD' : 'Prepaid',
        subtotal: itemsSubtotal,
        shippingCharge: shippingFee,
        discount: effectiveDiscount,
        couponCode: order.couponCode,
        items: mappedItems,
      });

      if (sr.success) {
        await saveOrderToNeon({
          id: order.id,
          shiprocketOrderId: sr.orderId ? String(sr.orderId) : undefined,
          shipmentId: sr.shipmentId ? String(sr.shipmentId) : undefined,
          awbCode: sr.awbCode || undefined,
          courierName: sr.courierName || undefined,
          labelUrl: sr.labelUrl || undefined,
          packageWeight: sr.packageWeight,
          trackingSyncedAt: new Date().toISOString(),
          lastShippingError: '',
          status: 'CONFIRMED',
          items: [],
        }).catch(() => {});
        recordShipmentEvent({
          orderId: order.id,
          awbCode: sr.awbCode || '',
          shipmentId: String(sr.shipmentId || ''),
          status: 'CONFIRMED',
          eventType: 'SHIPMENT_BOOKED',
          details: sr,
        });
        booked++;
      } else {
        failed++;
        const errMsg = sr.error || 'Shiprocket booking rejected';
        errors.push({ orderId: order.id, error: errMsg });
        await saveOrderToNeon({
          id: order.id,
          lastShippingError: errMsg,
          trackingSyncedAt: new Date().toISOString(),
          status: order.status,
          items: [],
        }).catch(() => {});
      }
    }

    return NextResponse.json({
      success: true,
      checked: unbooked.length,
      synced,
      booked,
      failed,
      errors,
    });
  } catch (error) {
    console.error('[Admin Sync All Orders API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to sync unbooked orders with Shiprocket' },
      { status: 500 }
    );
  }
}
