import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import { getSettingFromNeon, saveSettingToNeon } from '../../../../lib/db/neon';

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) return auth.response;

    const neonClientId = await getSettingFromNeon('GOOGLE_CLIENT_ID');
    const neonClientSecret = await getSettingFromNeon('GOOGLE_CLIENT_SECRET');

    const effectiveClientId = neonClientId || process.env.GOOGLE_CLIENT_ID || '';
    const hasSecret = !!(neonClientSecret || process.env.GOOGLE_CLIENT_SECRET);

    // Mask Client ID to prevent sensitive credential exposure in API response (SEC-05)
    const maskedClientId = effectiveClientId
      ? `${effectiveClientId.slice(0, 10)}...${effectiveClientId.slice(-6)}`
      : '';

    return NextResponse.json({
      success: true,
      google: {
        configured: !!(effectiveClientId && hasSecret),
        clientId: maskedClientId,
      },
      callbackUrl: `${process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'}/api/auth/oauth/callback`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Server error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) return auth.response;

    const body = await req.json();
    const { googleClientId, googleClientSecret } = body;

    // Persist to Neon Postgres app_settings (ignore masked placeholder values containing '...')
    if (
      googleClientId !== undefined &&
      googleClientId.trim() !== '' &&
      !googleClientId.includes('...')
    ) {
      await saveSettingToNeon('GOOGLE_CLIENT_ID', googleClientId.trim());
      process.env.GOOGLE_CLIENT_ID = googleClientId.trim();
    }
    if (googleClientSecret !== undefined && googleClientSecret.trim() !== '') {
      await saveSettingToNeon('GOOGLE_CLIENT_SECRET', googleClientSecret.trim());
      process.env.GOOGLE_CLIENT_SECRET = googleClientSecret.trim();
    }

    return NextResponse.json({
      success: true,
      message: 'Google OAuth credentials updated successfully in Neon database.',
      googleConfigured: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to update credentials';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
