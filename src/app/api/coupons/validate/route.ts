import { NextRequest, NextResponse } from 'next/server';
import { validateCouponInNeon } from '../../../../lib/db/neon';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const code = typeof body.code === 'string' ? body.code : '';
    const subtotal = Number(body.subtotal || 0);

    const result = await validateCouponInNeon(code, subtotal);
    if (!result.valid) {
      return NextResponse.json(
        { valid: false, error: result.error || 'Invalid coupon code.' },
        { status: 400 }
      );
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error('[Coupon Validate API] Error:', error);
    return NextResponse.json(
      { valid: false, error: 'Failed to validate coupon code.' },
      { status: 500 }
    );
  }
}
