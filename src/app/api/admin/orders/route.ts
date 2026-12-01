import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import { getAllOrdersFromNeon } from '../../../../lib/db/neon';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const sp = req.nextUrl.searchParams;
    const page = parseInt(sp.get('page') || '1', 10);
    const limit = parseInt(sp.get('limit') || '25', 10);
    const status = sp.get('status') || 'ALL';
    const search = sp.get('search') || undefined;

    const result = await getAllOrdersFromNeon({ page, limit, status, search });
    return NextResponse.json({
      success: true,
      orders: result.orders,
      total: result.total,
      metrics: result.metrics,
      page,
      limit,
    });
  } catch (error) {
    console.error('[Admin Orders API] GET error:', error);
    return NextResponse.json({ success: false, error: 'Failed to load orders' }, { status: 500 });
  }
}
