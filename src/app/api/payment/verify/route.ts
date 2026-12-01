import { NextRequest, NextResponse } from 'next/server';
import { verifyRazorpayPayment } from '../../../../lib/razorpay';
import { PaymentVerificationRequest } from '../../../../types/payment';
import {
  saveOrderToNeon,
  getOrderByIdFromNeon,
  markCheckoutRecovered,
  incrementCouponUsageInNeon,
} from '../../../../lib/db/neon';
import { sendOrderConfirmationEmail } from '../../../../lib/email/mailer';
import { createShiprocketOrder } from '../../../../lib/shiprocket';
import { recordShipmentEvent } from '../../../../lib/shippingLedger';

export async function POST(req: NextRequest) {
  try {
    const body: PaymentVerificationRequest = await req.json();

    if (!body.razorpay_order_id || !body.razorpay_payment_id) {
      return NextResponse.json(
        { success: false, error: 'Order ID and Payment ID are required' },
        { status: 400 }
      );
    }

    const verification = verifyRazorpayPayment(body);

    if (verification.verified) {
      const existingOrder = await getOrderByIdFromNeon(body.razorpay_order_id);

      // Persist / update verified payment record without wiping existing items/email/address (ORD-02)
      await saveOrderToNeon({
        id: body.razorpay_order_id,
        razorpayOrderId: body.razorpay_order_id,
        razorpayPaymentId: body.razorpay_payment_id,
        status: 'PAID',
        items: [],
      }).catch((err) => {
        console.warn('[Payment Verify] Failed to update order in Neon:', err);
      });

      const order = await getOrderByIdFromNeon(body.razorpay_order_id);

      if (order?.couponCode && existingOrder?.status !== 'PAID' && existingOrder?.status !== 'CONFIRMED') {
        await incrementCouponUsageInNeon(order.couponCode).catch(() => {});
      }

      if (order?.userEmail) {
        await markCheckoutRecovered(order.userEmail).catch(() => {});
      }

      // Idempotent server-side Shiprocket booking if not already created (SHIP-06)
      const addr = (order?.shippingAddress || {}) as Record<string, string>;
      if (order && !order.shiprocketOrderId && addr.pincode && (order.items?.length || 0) > 0) {
        try {
          const itemsList = (order.items || []) as Array<Record<string, unknown>>;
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
            paymentMethod: 'Prepaid',
            subtotal: Number(order.totalAmount || 0) + Number(order.discountAmount || 0),
            shippingCharge: 0,
            discount: Number(order.discountAmount || 0),
            couponCode: order.couponCode,
            items: itemsList.map((i) => ({
              name: String(i.name || i.title || 'Syndicate Garment'),
              sku: String(i.sku || i.productId || 'GN-SKU'),
              units: Number(i.units || i.quantity || 1),
              sellingPrice: Number(i.sellingPrice || i.price || 0),
            })),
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
            });
            recordShipmentEvent({
              orderId: order.id,
              awbCode: sr.awbCode || '',
              shipmentId: String(sr.shipmentId || ''),
              status: 'CONFIRMED',
              eventType: 'SHIPMENT_BOOKED',
              details: sr,
            });
          }
        } catch (srErr) {
          console.warn('[Payment Verify] Server-side Shiprocket fallback notice:', srErr);
        }
      }

      // Dispatch Order Confirmation Email
      if (order && order.userEmail) {
        try {
          await sendOrderConfirmationEmail({
            to: order.userEmail,
            orderId: order.id,
            customerName: addr.customerName || 'Collector',
            items: ((order.items as Array<Record<string, unknown>>) || []).map((i) => ({
              title: String(i.title || i.name || 'Syndicate Garment'),
              price: Number(i.price || i.sellingPrice || i.selling_price || 0),
              quantity: Number(i.quantity || i.units || 1),
              size: (i.size as string) || undefined,
              color: (i.color as string) || undefined,
            })),
            subtotal: Number(order.totalAmount || 0) + Number(order.discountAmount || 0),
            discount: Number(order.discountAmount || 0),
            totalAmount: order.totalAmount || 0,
            shippingAddress: addr,
          });
        } catch (err) {
          console.warn('[Payment Verify] Confirmation email notice:', err);
        }
      }

      return NextResponse.json({
        success: true,
        data: verification,
      });
    } else {
      return NextResponse.json(
        { success: false, error: verification.message },
        { status: 400 }
      );
    }
  } catch (error) {
    console.error('Payment verification error:', error);
    return NextResponse.json(
      { success: false, error: 'Error during payment verification' },
      { status: 500 }
    );
  }
}
