import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import { getAllUsersForAdmin } from '../../../../lib/auth/userDb';

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) return auth.response;

    // 2. Query parameters
    const searchParams = req.nextUrl.searchParams;
    const search = searchParams.get('search') || undefined;
    const role = searchParams.get('role') || undefined;
    const limit = parseInt(searchParams.get('limit') || '50', 10);
    const offset = parseInt(searchParams.get('offset') || '0', 10);

    // 3. Fetch users and aggregated metrics
    const result = await getAllUsersForAdmin({
      search,
      role,
      limit,
      offset,
    });

    return NextResponse.json({
      success: true,
      metrics: result.metrics,
      users: result.users,
      total: result.total,
    });
  } catch (error: unknown) {
    console.error('[Admin Team API] Error fetching users:', error);
    const message = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
