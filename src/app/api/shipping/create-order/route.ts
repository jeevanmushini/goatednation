import { NextRequest, NextResponse } from 'next/server';
import { createShiprocketOrder, computePackageSpecs } from '../../../../lib/shiprocket';
import { ShippingOrderPayload } from '../../../../types/shipping';
import {
  saveOrderToNeon,
  getOrderByIdFromNeon,
  markCheckoutRecovered,
  incrementCouponUsageInNeon,
  claimOrderCouponCounted,
  decrementProductStock,
  restoreProductStock,
  getProductsFromNeon,
  getCmsDataFromNeon,
  validateCouponInNeon,
} from '../../../../lib/db/neon';
import { Product } from '../../../../types/product';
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

    const existingOrder = await getOrderByIdFromNeon(payload.orderId);

    // Prevent COD hijacking of an existing Prepaid / Razorpay order
    if (payload.paymentMethod === 'COD' && existingOrder?.razorpayOrderId) {
      return NextResponse.json(
        { success: false, error: 'Cannot convert an existing Razorpay order to COD.' },
        { status: 409 }
      );
    }

    const finalOrderId =
      payload.paymentMethod === 'COD' && !existingOrder
        ? `AS-${Date.now().toString(36).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`
        : payload.orderId;

    // SEC-02: For Prepaid orders, require either an existing PAID/CONFIRMED order in DB or Admin auth
    if (payload.paymentMethod === 'Prepaid') {
      const isPaid =
        existingOrder &&
        (existingOrder.status === 'PAID' || existingOrder.status === 'CONFIRMED');
      if (!isPaid) {
        const adminCheck = await requireAdmin(req);
        if (!adminCheck.authorized) {
          return NextResponse.json(
            {
              success: false,
              error: 'Prepaid order payment must be verified before shipment creation.',
            },
            { status: 403 }
          );
        }
      }
    }

    // Idempotency: if Shiprocket order already created by server verify/webhook, return it
    if (existingOrder?.shiprocketOrderId) {
      return NextResponse.json({
        success: true,
        message: 'Shiprocket shipment already manifested',
        data: {
          success: true,
          orderId: Number(existingOrder.shiprocketOrderId) || existingOrder.shiprocketOrderId,
          shipmentId: existingOrder.shipmentId
            ? Number(existingOrder.shipmentId) || existingOrder.shipmentId
            : undefined,
          awbCode: existingOrder.awbCode || '',
          courierName: existingOrder.courierName || 'Shiprocket Express',
          status: existingOrder.status || 'CONFIRMED',
        },
      });
    }

    // Re-calculate authoritative prices, discount & shipping charge on server (Audit Sec 4)
    let authoritativeSubtotal = Number(payload.subtotal || 0);
    let authoritativeDiscount = Number(payload.discount || 0);
    let authoritativeShipping = Number(payload.shippingCharge || 0);
    let authoritativeItems = payload.items;

    if (existingOrder && existingOrder.items && existingOrder.items.length > 0 && existingOrder.totalAmount) {
      // Reuse server-verified prepaid order amounts saved at payment creation
      authoritativeDiscount = Number(existingOrder.discountAmount || 0);
      authoritativeShipping = Number(existingOrder.shippingCharge || 0);
      authoritativeSubtotal =
        Number(existingOrder.totalAmount) + authoritativeDiscount - authoritativeShipping;
    } else {
      let catalog: Product[] = await getProductsFromNeon().catch(() => []);
      if (!catalog || catalog.length === 0) {
        const cms = await getCmsDataFromNeon<{ products?: Product[] }>().catch(() => null);
        if (cms?.products) catalog = cms.products;
      }

      if (catalog.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Product catalog is temporarily unavailable.' },
          { status: 503 }
        );
      }

      if (catalog.length > 0) {
        let computedSubtotal = 0;
        const resolved: Array<
          ShippingOrderPayload['items'][number] & {
            productId?: string;
            size?: string;
            color?: string;
            image?: string;
          }
        > = [];
        for (const item of payload.items) {
          const baseProductId = item.sku?.includes('-')
            ? item.sku.split('-').slice(0, -1).join('-')
            : item.sku;
          const prod = catalog.find(
            (p) => p.id === baseProductId || p.id === item.sku || p.title === item.name
          );
          if (!prod) {
            return NextResponse.json(
              { success: false, error: `Invalid product SKU in order: ${item.sku || item.name}` },
              { status: 400 }
            );
          }
          const units = Math.max(1, Math.floor(Number(item.units || 1)));
          if (prod.stockCount != null && Number(prod.stockCount) < units) {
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
          computedSubtotal += Number(prod.price) * units;
          const rawItem = item as { size?: string; color?: string };
          const skuSuffix = item.sku?.includes('-') ? item.sku.split('-').pop() : undefined;
          const resolvedSize = rawItem.size || (skuSuffix && skuSuffix !== 'STD' && skuSuffix !== 'SKU' ? skuSuffix : undefined);
          resolved.push({
            productId: prod.id,
            name: prod.title,
            sku: item.sku || `${prod.id}-STD`,
            units,
            sellingPrice: Number(prod.price),
            ...(resolvedSize ? { size: resolvedSize } : {}),
            ...(rawItem.color ? { color: rawItem.color } : {}),
            ...(prod.images?.[0] ? { image: prod.images[0] } : {}),
          });
        }

        authoritativeItems = resolved;
        authoritativeSubtotal = computedSubtotal;
        authoritativeDiscount = 0;

        if (payload.couponCode) {
          const couponRes = await validateCouponInNeon(
            payload.couponCode,
            authoritativeSubtotal
          ).catch(() => ({ valid: false, discountAmount: 0 }));
          if (couponRes.valid && couponRes.discountAmount) {
            authoritativeDiscount = couponRes.discountAmount;
          }
        }

        const cmsData = await getCmsDataFromNeon<{
          settings?: { freeShippingThreshold?: number; standardShippingRate?: number };
        }>().catch(() => null);
        const threshold = Number(cmsData?.settings?.freeShippingThreshold ?? 999);
        const stdShipping = Number(cmsData?.settings?.standardShippingRate ?? 99);
        authoritativeShipping = authoritativeSubtotal >= threshold ? 0 : stdShipping;
      }
    }

    const specs = computePackageSpecs(authoritativeItems, payload.weight, payload.dimensions);
    const verifiedPayload: ShippingOrderPayload = {
      ...payload,
      orderId: finalOrderId,
      items: authoritativeItems,
      subtotal: authoritativeSubtotal,
      discount: authoritativeDiscount,
      shippingCharge: authoritativeShipping,
      weight: specs.weight,
    };

    const stockItemsToReserve =
      payload.paymentMethod === 'COD' && !existingOrder
        ? authoritativeItems
            .map((i) => {
              const itemWithId = i as { productId?: string; sku?: string; units?: number };
              const baseProductId =
                itemWithId.productId ||
                (itemWithId.sku?.includes('-')
                  ? itemWithId.sku.split('-').slice(0, -1).join('-')
                  : itemWithId.sku);
              return baseProductId
                ? { productId: baseProductId, quantity: Number(i.units || 1) }
                : null;
            })
            .filter((x): x is { productId: string; quantity: number } => Boolean(x))
        : [];

    if (stockItemsToReserve.length > 0) {
      const stockRes = await decrementProductStock(stockItemsToReserve);
      if (!stockRes.success) {
        return NextResponse.json(
          {
            success: false,
            error: stockRes.error || 'One or more items are out of stock.',
          },
          { status: 409 }
        );
      }
    }

    const shiprocketOrder = await createShiprocketOrder(verifiedPayload);

    // SHIP-01: Do not fake success if Shiprocket returned an error
    if (!shiprocketOrder.success) {
      if (stockItemsToReserve.length > 0) {
        await restoreProductStock(stockItemsToReserve).catch(() => {});
      }
      return NextResponse.json(
        {
          success: false,
          error: shiprocketOrder.error || 'Shiprocket rejected the shipment request.',
        },
        { status: 502 }
      );
    }

    const totalAmount = Math.max(
      0,
      authoritativeSubtotal - authoritativeDiscount + authoritativeShipping
    );

    // 1. Persist order + full Shiprocket shipment metadata to Neon Postgres (PROD-04 & Sec 13)
    await saveOrderToNeon({
      id: finalOrderId,
      userEmail: payload.email,
      shiprocketOrderId: shiprocketOrder.orderId ? String(shiprocketOrder.orderId) : undefined,
      shipmentId: shiprocketOrder.shipmentId ? String(shiprocketOrder.shipmentId) : undefined,
      awbCode: shiprocketOrder.awbCode || undefined,
      courierName: shiprocketOrder.courierName || undefined,
      labelUrl: shiprocketOrder.labelUrl || undefined,
      shippingCharge: authoritativeShipping,
      packageWeight: shiprocketOrder.packageWeight ?? specs.weight,
      trackingSyncedAt: new Date().toISOString(),
      lastShippingError: '',
      status: 'CONFIRMED',
      items: authoritativeItems,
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
      discountAmount: authoritativeDiscount,
      couponCode: payload.couponCode,
    }).catch((err) => {
      console.warn('[Shipping API] Failed to record order in Neon:', err);
    });

    if (payload.email) {
      await markCheckoutRecovered(payload.email).catch(() => { });
    }
    if (payload.couponCode && payload.paymentMethod === 'COD') {
      const claimedCoupon = await claimOrderCouponCounted(finalOrderId).catch(() => false);
      if (claimedCoupon) {
        await incrementCouponUsageInNeon(payload.couponCode).catch(() => { });
      }
    }

    // 2. Record shipment event in persistent shipping ledger (BUG-08)
    recordShipmentEvent({
      orderId: finalOrderId,
      awbCode: shiprocketOrder.awbCode || '',
      shipmentId: String(shiprocketOrder.shipmentId || ''),
      status: 'CONFIRMED',
      eventType: 'SHIPMENT_BOOKED',
      details: shiprocketOrder,
    });

    // 3. Dispatch Visual Order Confirmation & Receipt Email for COD orders (Prepaid sends on /api/payment/verify)
    if (payload.email && payload.paymentMethod === 'COD') {
      try {
        await sendOrderConfirmationEmail({
          to: payload.email,
          orderId: finalOrderId,
          customerName: payload.customerName || 'Collector',
          items: (authoritativeItems || []).map((i) => {
            const rec = i as unknown as Record<string, unknown>;
            return {
              title: i.name,
              price: i.sellingPrice ?? (rec.selling_price as number) ?? 0,
              quantity: i.units || 1,
              size: (typeof rec.size === 'string' ? rec.size : undefined) || (i.sku?.includes('-') ? i.sku.split('-').pop() : undefined),
              color: typeof rec.color === 'string' ? rec.color : undefined,
              image: typeof rec.image === 'string' && rec.image.trim() ? rec.image.trim() : undefined,
            };
          }),
          subtotal: authoritativeSubtotal,
          shippingCharge: authoritativeShipping,
          discount: authoritativeDiscount,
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
      orderId: finalOrderId,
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
