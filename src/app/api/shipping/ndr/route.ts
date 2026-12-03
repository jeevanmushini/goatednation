import { NextRequest, NextResponse } from 'next/server';
import { getNDRDetails, retryNDRDelivery } from '../../../../lib/shiprocket';
import { requireAdmin } from '../../../../lib/auth/adminAuth';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const result = await getNDRDetails();
    return NextResponse.json(result);
  } catch (error) {
    console.error('[NDR API] Error fetching NDRs:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error fetching NDR details' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.authorized) return auth.response;

  try {
    const { awbCode, action, rescheduledDate } = await req.json();

    if (!awbCode || (action !== 'reattempt' && action !== 'return')) {
      return NextResponse.json(
        { success: false, error: 'awbCode and valid action (reattempt | return) are required' },
        { status: 400 }
      );
    }

    const result = await retryNDRDelivery(awbCode, action, rescheduledDate);
    if (!result.success) {
      return NextResponse.json(result, { status: 400 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error('[NDR API] Error updating NDR:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error updating NDR' },
      { status: 500 }
    );
  }
}

