import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/adminAuth';
import { getAdminTicketsFromNeon, getAdminTicketMetricsFromNeon } from '@/lib/db/neon';

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) return auth.response;

    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status') || undefined;
    const category = searchParams.get('category') || undefined;
    const priority = searchParams.get('priority') || undefined;
    const search = searchParams.get('search') || undefined;
    const limit = searchParams.get('limit') ? Number(searchParams.get('limit')) : 50;
    const offset = searchParams.get('offset') ? Number(searchParams.get('offset')) : 0;

    const [ticketData, metrics] = await Promise.all([
      getAdminTicketsFromNeon({ status, category, priority, search, limit, offset }),
      getAdminTicketMetricsFromNeon(),
    ]);

    return NextResponse.json({
      success: true,
      tickets: ticketData.tickets,
      total: ticketData.total,
      metrics,
    });
  } catch (error: unknown) {
    console.error('[Admin Tickets API] Error:', error);
    const errMessage = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json(
      { success: false, error: errMessage },
      { status: 500 }
    );
  }
}
