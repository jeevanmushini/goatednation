import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import {
  getCouponsFromNeon,
  upsertCouponInNeon,
  deleteCouponFromNeon,
} from '../../../../lib/db/neon';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  const coupons = await getCouponsFromNeon();
  return NextResponse.json({ success: true, coupons });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const body = await req.json();
    if (!body.code || body.discountValue == null || Number(body.discountValue) <= 0) {
      return NextResponse.json(
        { success: false, error: 'Coupon code and positive discount value are required.' },
        { status: 400 }
      );
    }

    const coupon = await upsertCouponInNeon({
      id: body.id,
      code: String(body.code),
      discountType: body.discountType === 'FLAT' ? 'FLAT' : 'PERCENT',
      discountValue: Number(body.discountValue),
      minOrderAmount: body.minOrderAmount != null ? Number(body.minOrderAmount) : 0,
      maxDiscountAmount: body.maxDiscountAmount != null ? Number(body.maxDiscountAmount) : null,
      usageLimit: body.usageLimit != null ? Number(body.usageLimit) : null,
      expiresAt: body.expiresAt || null,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
      description: body.description ? String(body.description) : undefined,
    });

    if (!coupon) {
      return NextResponse.json({ success: false, error: 'Failed to save coupon.' }, { status: 500 });
    }
    return NextResponse.json({ success: true, coupon });
  } catch (error) {
    console.error('[Admin Coupons API] POST error:', error);
    return NextResponse.json({ success: false, error: 'Invalid request body' }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  return POST(req);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  const codeOrId = req.nextUrl.searchParams.get('id') || req.nextUrl.searchParams.get('code');
  if (!codeOrId) {
    return NextResponse.json({ success: false, error: 'Missing coupon id or code' }, { status: 400 });
  }

  const ok = await deleteCouponFromNeon(codeOrId);
  return NextResponse.json({ success: ok });
}
