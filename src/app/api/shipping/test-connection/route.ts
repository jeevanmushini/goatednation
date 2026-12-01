import { NextRequest, NextResponse } from 'next/server';
import { testShiprocketConnection } from '../../../../lib/shiprocket';
import { requireAdmin } from '../../../../lib/auth/adminAuth';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const result = await testShiprocketConnection();
    return NextResponse.json(result);
  } catch (error) {
    console.error('[Test Connection API] Error:', error);
    return NextResponse.json(
      { connected: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

