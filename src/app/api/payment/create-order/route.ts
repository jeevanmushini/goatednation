import { NextRequest, NextResponse } from 'next/server';
import { createRazorpayOrder, getRazorpayKeys } from '../../../../lib/razorpay';
import { RazorpayOrderRequest } from '../../../../types/payment';
import {
  getProductsFromNeon,
  getCmsDataFromNeon,
  validateCouponInNeon,
  saveOrderToNeon,
} from '../../../../lib/db/neon';
import { Product } from '../../../../types/product';

interface OrderCreateBody extends RazorpayOrderRequest {
  items?: Array<{
    productId: string;
    title?: string;
    quantity: number;
    size?: string;
    color?: string;
  }>;
  couponCode?: string;
  isPrepaid?: boolean;
  customerEmail?: string;
  shippingAddress?: Record<string, unknown>;
}

export async function POST(req: NextRequest) {
  try {
    const body: OrderCreateBody = await req.json();

    if (!Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Cart items are required to create a payment order.' },
        { status: 400 }
      );
    }

    let authoritativeAmount = 0;
    let discountAmount = 0;
    let shipping = 0;
    let appliedCouponCode: string | undefined;
    const resolvedItems: Array<Record<string, unknown>> = [];

    // Server-side price, stock & coupon calculation (CPN-04)
    let catalog: Product[] = await getProductsFromNeon();
    if (!catalog || catalog.length === 0) {
      const cms = await getCmsDataFromNeon<{ products?: Product[] }>();
      if (cms?.products) catalog = cms.products;
    }

    if (!catalog || catalog.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Product catalog is temporarily unavailable. Please try again.' },
        { status: 503 }
      );
    }

    let subtotal = 0;
    for (const item of body.items) {
      const prod = catalog.find((p) => p.id === item.productId);
      if (!prod) {
        return NextResponse.json(
          { success: false, error: `Invalid product in cart: ${item.productId}` },
          { status: 400 }
        );
      }
      const qty = Math.max(1, Math.floor(Number(item.quantity || 1)));
      if (prod.stockCount != null && Number(prod.stockCount) < qty) {
        return NextResponse.json(
          {
            success: false,
            error:
              Number(prod.stockCount) <= 0
                ? `${prod.title} is currently out of stock.`
                : `Only ${prod.stockCount} units of ${prod.title} remaining.`,
          },
          { status: 400 }
        );
      }
      subtotal += Number(prod.price) * qty;
      resolvedItems.push({
        productId: prod.id,
        title: prod.title,
        name: prod.title,
        sku: `${prod.id}-${item.size || 'L'}`,
        units: qty,
        quantity: qty,
        price: Number(prod.price),
        sellingPrice: Number(prod.price),
        size: item.size,
        color: item.color,
        image: prod.images?.[0],
      });
    }

    if (body.couponCode && body.couponCode.trim()) {
      const couponRes = await validateCouponInNeon(body.couponCode.trim(), subtotal);
      if (!couponRes.valid) {
        return NextResponse.json(
          { success: false, error: couponRes.error || 'Invalid or expired coupon code.' },
          { status: 400 }
        );
      }
      if (couponRes.discountAmount) {
        discountAmount = couponRes.discountAmount;
        appliedCouponCode = couponRes.code;
      }
    }

    const cmsData = await getCmsDataFromNeon<{
      settings?: {
        freeShippingThreshold?: number;
        standardShippingRate?: number;
        prepaidDiscountPercent?: number;
      };
    }>();
    const prepaidPct = Number(cmsData?.settings?.prepaidDiscountPercent ?? 15);
    if (body.isPrepaid !== false && prepaidPct > 0) {
      const afterCoupon = Math.max(0, subtotal - discountAmount);
      const prepaidDiscount = Math.round((afterCoupon * prepaidPct) / 100);
      discountAmount += prepaidDiscount;
    }
    const threshold = Number(cmsData?.settings?.freeShippingThreshold ?? 999);
    const stdShipping = Number(cmsData?.settings?.standardShippingRate ?? 99);
    shipping = subtotal >= threshold ? 0 : stdShipping;
    authoritativeAmount = Math.max(1, subtotal - discountAmount + shipping);

    if (!authoritativeAmount || authoritativeAmount <= 0) {
      return NextResponse.json(
        { success: false, error: 'Amount must be greater than zero' },
        { status: 400 }
      );
    }

    const order = await createRazorpayOrder({
      amount: authoritativeAmount,
      currency: 'INR',
      receipt: body.receipt,
      notes: body.notes,
    });
    const { keyId } = getRazorpayKeys();

    // Persist pre-payment PENDING order intent so webhooks & verify have full context (SHIP-06)
    const persisted = await saveOrderToNeon({
      id: order.id,
      userEmail: body.customerEmail || body.notes?.email,
      razorpayOrderId: order.id,
      status: 'PENDING',
      items: resolvedItems,
      shippingAddress: body.shippingAddress || {},
      totalAmount: authoritativeAmount,
      shippingCharge: shipping,
      discountAmount,
      couponCode: appliedCouponCode,
    });
    if (!persisted && process.env.NODE_ENV === 'production') {
      return NextResponse.json(
        { success: false, error: 'Failed to persist pending order intent. Please retry.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      order,
      keyId,
      authoritativeAmount,
      discountAmount,
      couponCode: appliedCouponCode,
    });
  } catch (error) {
    console.error('Payment order creation error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create payment order' },
      { status: 500 }
    );
  }
}
