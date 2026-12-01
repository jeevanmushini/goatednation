import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/adminAuth';
import { getOrderByIdFromNeon, saveOrderToNeon } from '@/lib/db/neon';
import { createShiprocketOrder, checkPincodeServiceability, assignAWB } from '@/lib/shiprocket';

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

    if (!addr.pincode || items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Order is missing shipping address or items required for Shiprocket sync.' },
        { status: 400 }
      );
    }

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
      paymentMethod: addr.paymentMethod === 'COD' ? 'COD' : 'Prepaid',
      subtotal: Number(order.totalAmount || 0) + Number(order.discountAmount || 0),
      shippingCharge: 0,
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
      return NextResponse.json(
        { success: false, error: shiprocketOrder.error || 'Shiprocket sync failed' },
        { status: 502 }
      );
    }

    let awbCode = shiprocketOrder.awbCode || order.awbCode || '';
    if (!awbCode && shiprocketOrder.shipmentId) {
      const svc = await checkPincodeServiceability(addr.pincode);
      if (svc.recommendedCourier?.courierCompanyId) {
        const awbRes = await assignAWB(shiprocketOrder.shipmentId, svc.recommendedCourier.courierCompanyId);
        if (awbRes.success && awbRes.awbCode) {
          awbCode = awbRes.awbCode;
        }
      }
    }

    await saveOrderToNeon({
      id: order.id,
      userEmail: order.userEmail,
      shiprocketOrderId: shiprocketOrder.orderId ? String(shiprocketOrder.orderId) : order.shiprocketOrderId,
      awbCode: awbCode || undefined,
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
      awbCode,
    });
  } catch (error) {
    console.error('[Admin Orders Sync API] Error:', error);
    return NextResponse.json({ success: false, error: 'Failed to sync order with Shiprocket' }, { status: 500 });
  }
}
