import { NextRequest, NextResponse } from 'next/server';
import { createShiprocketOrder } from '../../../../lib/shiprocket';
import { ShippingOrderPayload } from '../../../../types/shipping';
import {
  saveOrderToNeon,
  getOrderByIdFromNeon,
  markCheckoutRecovered,
  incrementCouponUsageInNeon,
} from '../../../../lib/db/neon';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';
import { sendOrderConfirmationEmail } from '../../../../lib/email/mailer';
import { requireAdmin } from '../../../../lib/auth/adminAuth';

export async function POST(req: NextRequest) {
  try {
    const payload: ShippingOrderPayload = await req.json();

    if (!payload.orderId || !payload.pincode || !payload.items?.length) {
      return NextResponse.json(
        { success: false, error: 'Missing required order fields for Shiprocket' },
        { status: 400 }
      );
    }

    // SEC-02: For Prepaid orders, require either an existing PAID/CONFIRMED order in DB or Admin auth
    if (payload.paymentMethod === 'Prepaid') {
      const existing = await getOrderByIdFromNeon(payload.orderId);
      const isPaid = existing && (existing.status === 'PAID' || existing.status === 'CONFIRMED');
      if (!isPaid) {
        const adminCheck = await requireAdmin(req);
        if (!adminCheck.authorized) {
          return NextResponse.json(
            { success: false, error: 'Prepaid order payment must be verified before shipment creation.' },
            { status: 403 }
          );
        }
      }
    }

    const existingOrder = await getOrderByIdFromNeon(payload.orderId);
    // Idempotency: if Shiprocket order already created by server verify/webhook, return it
    if (existingOrder?.shiprocketOrderId) {
      return NextResponse.json({
        success: true,
        message: 'Shiprocket shipment already manifested',
        data: {
          success: true,
          orderId: Number(existingOrder.shiprocketOrderId) || existingOrder.shiprocketOrderId,
          awbCode: existingOrder.awbCode || '',
          courierName: 'Shiprocket Express',
          status: existingOrder.status || 'CONFIRMED',
        },
      });
    }

    const shiprocketOrder = await createShiprocketOrder(payload);

    // SHIP-01: Do not fake success if Shiprocket returned an error
    if (!shiprocketOrder.success) {
      return NextResponse.json(
        {
          success: false,
          error: shiprocketOrder.error || 'Shiprocket rejected the shipment request.',
        },
        { status: 502 }
      );
    }

    const discount = Number(payload.discount || 0);
    const totalAmount = Math.max(0, (payload.subtotal || 0) - discount + (payload.shippingCharge || 0));

    // 1. Persist order details to Neon Postgres app_orders table (PROD-04)
    await saveOrderToNeon({
      id: payload.orderId,
      userEmail: payload.email,
      shiprocketOrderId: shiprocketOrder.orderId ? String(shiprocketOrder.orderId) : undefined,
      awbCode: shiprocketOrder.awbCode || undefined,
      status: 'CONFIRMED',
      items: payload.items,
      shippingAddress: {
        customerName: payload.customerName,
        phone: payload.phone,
        address: payload.address,
        city: payload.city,
        state: payload.state,
        pincode: payload.pincode,
        paymentMethod: payload.paymentMethod,
      },
      totalAmount,
      discountAmount: discount,
      couponCode: payload.couponCode,
    }).catch((err) => {
      console.warn('[Shipping API] Failed to record order in Neon:', err);
    });

    if (payload.email) {
      await markCheckoutRecovered(payload.email).catch(() => {});
    }
    if (payload.couponCode && payload.paymentMethod === 'COD') {
      await incrementCouponUsageInNeon(payload.couponCode).catch(() => {});
    }

    // 2. Record shipment event in persistent shipping ledger (BUG-08)
    recordShipmentEvent({
      orderId: payload.orderId,
      awbCode: shiprocketOrder.awbCode || '',
      shipmentId: String(shiprocketOrder.shipmentId || ''),
      status: 'CONFIRMED',
      eventType: 'SHIPMENT_BOOKED',
      details: shiprocketOrder,
    });

    // 3. Dispatch Visual Order Confirmation & Receipt Email
    if (payload.email) {
      try {
        await sendOrderConfirmationEmail({
          to: payload.email,
          orderId: payload.orderId,
          customerName: payload.customerName || 'Collector',
          items: (payload.items || []).map((i) => ({
            title: i.name,
            price: i.sellingPrice ?? (i as Record<string, unknown>).selling_price as number ?? 0,
            quantity: i.units || 1,
            size: i.sku?.includes('-') ? i.sku.split('-').pop() : undefined,
          })),
          subtotal: payload.subtotal || 0,
          shippingCharge: payload.shippingCharge || 0,
          discount,
          totalAmount,
          shippingAddress: {
            customerName: payload.customerName,
            address: payload.address,
            city: payload.city,
            state: payload.state,
            pincode: payload.pincode,
            phone: payload.phone,
          },
        });
      } catch (err) {
        console.error('[Shipping API] Order confirmation email error:', err);
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Shiprocket shipment created successfully',
      data: shiprocketOrder,
    });
  } catch (error) {
    console.error('Shiprocket order creation error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create Shiprocket order' },
      { status: 500 }
    );
  }
}
