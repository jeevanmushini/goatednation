import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '../../../../lib/auth/adminAuth';
import { getUserNotificationPrefs, updateUserNotificationPrefs } from '../../../../lib/db/neon';

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.authorized) return auth.response;

  const prefs = await getUserNotificationPrefs(auth.payload.email);
  return NextResponse.json({ success: true, prefs });
}

export async function PATCH(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const body = await req.json();
    const prefs = {
      orderUpdates: Boolean(body.orderUpdates ?? true),
      newDrops: Boolean(body.newDrops ?? true),
      promotions: Boolean(body.promotions ?? false),
    };
    await updateUserNotificationPrefs(auth.payload.email, prefs);
    return NextResponse.json({ success: true, prefs });
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid preferences payload' }, { status: 400 });
  }
}
