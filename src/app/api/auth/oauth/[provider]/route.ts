import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { UserRole } from '../../../../../types/auth';
import { getSettingFromNeon } from '../../../../../lib/db/neon';

const OAUTH_STATE_SECRET =
  process.env.JWT_SECRET ||
  (process.env.NODE_ENV === 'production'
    ? ''
    : 'goated-nation-tokyo-jwt-super-secret-key-2026-secure');

function isAllowedOAuthHost(host: string): boolean {
  const cleanHost = host.split(':')[0].toLowerCase();
  if (cleanHost === 'localhost' || cleanHost === '127.0.0.1') return true;
  if (cleanHost === 'goatednation.com' || cleanHost.endsWith('.goatednation.com')) return true;
  const configured = [process.env.SITE_URL, process.env.NEXT_PUBLIC_SITE_URL]
    .filter(Boolean)
    .map((u) => {
      try {
        return new URL(u as string).hostname.toLowerCase();
      } catch {
        return '';
      }
    })
    .filter(Boolean);
  return configured.includes(cleanHost);
}

function resolveRequestOrigin(req: NextRequest): string {
  const fwdHost = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const fwdProto =
    req.headers.get('x-forwarded-proto') ||
    (fwdHost?.includes('localhost') || fwdHost?.startsWith('127.0.0.1') ? 'http' : 'https');
  if (fwdHost && isAllowedOAuthHost(fwdHost)) {
    return `${fwdProto}://${fwdHost}`.replace(/\/+$/, '');
  }
  return (
    process.env.SITE_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    req.nextUrl.origin ||
    'http://localhost:3000'
  ).replace(/\/+$/, '');
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider } = await context.params;
  const searchParams = req.nextUrl.searchParams;
  const redirectTo = searchParams.get('redirect') || '/';
  const targetRole: UserRole = 'CUSTOMER';
  const siteUrl = resolveRequestOrigin(req);

  if (provider !== 'google') {
    return NextResponse.redirect(`${siteUrl}/login?error=UnsupportedProvider`);
  }

  // Resolve OAuth credentials from env OR app_settings DB (fixes OAuth config split-brain)
  const googleClientId =
    process.env.GOOGLE_CLIENT_ID?.trim() || (await getSettingFromNeon('GOOGLE_CLIENT_ID'))?.trim();
  const googleClientSecret =
    process.env.GOOGLE_CLIENT_SECRET?.trim() || (await getSettingFromNeon('GOOGLE_CLIENT_SECRET'))?.trim();

  if (!googleClientId || !googleClientSecret) {
    console.warn('[OAuth] Google Client ID or Secret missing');
    return NextResponse.redirect(`${siteUrl}/login?error=GoogleCredentialsMissing`);
  }

  const customCallback =
    process.env.GOOGLE_CALLBACK_URL?.trim() || process.env.GOOGLE_REDIRECT_URI?.trim();
  const redirectUri = customCallback || `${siteUrl}/api/auth/oauth/callback`;

  const safeRedirect = redirectTo.startsWith('/') && !redirectTo.startsWith('//') ? redirectTo : '/';
  const nonce = crypto.randomBytes(16).toString('hex');

  const payload = Buffer.from(
    JSON.stringify({
      provider: 'google',
      role: targetRole,
      redirect: safeRedirect,
      nonce,
      redirectUri,
      iat: Date.now(),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', OAUTH_STATE_SECRET).update(payload).digest('base64url');
  const state = `${payload}.${sig}`;

  const googleAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(
    googleClientId
  )}&redirect_uri=${encodeURIComponent(
    redirectUri
  )}&response_type=code&scope=openid%20email%20profile&access_type=offline&prompt=select_account&state=${encodeURIComponent(state)}`;

  const hostname = new URL(siteUrl).hostname;
  const cookieDomain = hostname.endsWith('goatednation.com') ? '.goatednation.com' : undefined;

  const res = NextResponse.redirect(googleAuthUrl);
  res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.cookies.set('oauth_nonce', nonce, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    ...(cookieDomain ? { domain: cookieDomain } : {}),
    maxAge: 600, // 10 minutes
  });
  return res;
}
