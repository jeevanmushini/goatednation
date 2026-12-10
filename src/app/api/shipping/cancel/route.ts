import { NextRequest, NextResponse } from 'next/server';
import { cancelShiprocketOrder } from '../../../../lib/shiprocket';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import {
  getOrderByIdFromNeon,
  updateOrderStatusInNeon,
  restoreOrderInventoryAndCoupon,
} from '../../../../lib/db/neon';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const { orderIds, internalOrderId } = (await req.json()) as {
      orderIds?: Array<number | string>;
      internalOrderId?: string;
    };

    const existingOrder = internalOrderId ? await getOrderByIdFromNeon(internalOrderId) : null;
    if (existingOrder) {
      const st = String(existingOrder.status || '').toUpperCase();
      if (['DELIVERED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'REFUNDED', 'CANCELLED'].includes(st)) {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot cancel shipment when order status is ${st}.`,
          },
          { status: 400 }
        );
      }
    }

    const numericIds = (
      orderIds && orderIds.length > 0
        ? orderIds
        : existingOrder?.shiprocketOrderId
        ? [existingOrder.shiprocketOrderId]
        : []
    )
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0);

    if (numericIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Valid numeric Shiprocket orderIds array is required' },
        { status: 400 }
      );
    }

    const result = await cancelShiprocketOrder(numericIds);

    // Only update local shipment state after Shiprocket confirms cancellation
    if (result.success && existingOrder) {
      await updateOrderStatusInNeon(existingOrder.id, 'CANCELLED').catch(() => {});
      await restoreOrderInventoryAndCoupon(existingOrder).catch(() => {});
      recordShipmentEvent({
        orderId: existingOrder.id,
        awbCode: existingOrder.awbCode || '',
        shipmentId: existingOrder.shipmentId || '',
        status: 'CANCELLED',
        eventType: 'SHIPMENT_CANCELLED_ADMIN',
        details: { shiprocketOrderIds: numericIds, note: 'Payment refund handled separately' },
      });
    }

    return NextResponse.json(result, { status: result.success ? 200 : 502 });
  } catch (error) {
    console.error('[Cancel Order API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error while cancelling order' },
      { status: 500 }
    );
  }
}
