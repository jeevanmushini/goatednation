import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { findOrCreateOAuthUser, findUserByEmail } from '../../../../../lib/auth/userDb';
import { signJwt } from '../../../../../lib/auth/jwt';
import { UserRole } from '../../../../../types/auth';
import { sendWelcomeEmail } from '../../../../../lib/email/mailer';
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

export async function GET(req: NextRequest) {
  const searchParams = req.nextUrl.searchParams;
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const errorParam = searchParams.get('error');
  const siteUrl = resolveRequestOrigin(req);

  if (errorParam) {
    console.error('[OAuth Callback] Provider returned error:', errorParam);
    return NextResponse.redirect(
      `${siteUrl}/login?error=OAuthFailed&details=${encodeURIComponent(errorParam)}`
    );
  }

  if (!code || !state) {
    return NextResponse.redirect(`${siteUrl}/login?error=OAuthCodeOrStateMissing`);
  }

  // 1. Verify HMAC-signed state + httpOnly nonce cookie (SEC-06)
  const expectedNonce = req.cookies.get('oauth_nonce')?.value;
  let redirectTo = '/';
  let signedRedirectUri: string | undefined;
  const role: UserRole = 'CUSTOMER';

  try {
    const [payloadB64, sigB64] = state.split('.');
    if (!payloadB64 || !sigB64 || !OAUTH_STATE_SECRET) {
      return NextResponse.redirect(`${siteUrl}/login?error=InvalidOAuthState`);
    }
    const expectedSig = crypto
      .createHmac('sha256', OAUTH_STATE_SECRET)
      .update(payloadB64)
      .digest('base64url');
    const sigBuf = Buffer.from(sigB64);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return NextResponse.redirect(`${siteUrl}/login?error=InvalidOAuthState`);
    }

    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (parsed.iat && Date.now() - Number(parsed.iat) > 15 * 60 * 1000) {
      return NextResponse.redirect(`${siteUrl}/login?error=OAuthStateExpired`);
    }
    if (!expectedNonce || parsed.nonce !== expectedNonce) {
      console.warn('[OAuth Callback] Nonce mismatch:', {
        hasCookie: Boolean(expectedNonce),
        host: req.headers.get('host'),
        fwdHost: req.headers.get('x-forwarded-host'),
      });
      return NextResponse.redirect(`${siteUrl}/login?error=OAuthCsrfMismatch`);
    }
    if (parsed.redirect && typeof parsed.redirect === 'string') {
      if (parsed.redirect.startsWith('/') && !parsed.redirect.startsWith('//')) {
        redirectTo = parsed.redirect;
      }
    }
    if (parsed.redirectUri && typeof parsed.redirectUri === 'string') {
      signedRedirectUri = parsed.redirectUri;
    }
  } catch {
    return NextResponse.redirect(`${siteUrl}/login?error=InvalidOAuthState`);
  }

  try {
    const clientId =
      process.env.GOOGLE_CLIENT_ID?.trim() || (await getSettingFromNeon('GOOGLE_CLIENT_ID'))?.trim();
    const clientSecret =
      process.env.GOOGLE_CLIENT_SECRET?.trim() || (await getSettingFromNeon('GOOGLE_CLIENT_SECRET'))?.trim();

    const customCallback =
      process.env.GOOGLE_CALLBACK_URL?.trim() || process.env.GOOGLE_REDIRECT_URI?.trim();
    const redirectUri = signedRedirectUri || customCallback || `${siteUrl}/api/auth/oauth/callback`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId || '',
        client_secret: clientSecret || '',
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) {
      console.error('[Google OAuth] Token exchange error:', tokenData);
      throw new Error(
        tokenData.error_description || tokenData.error || 'Failed to exchange Google authorization code'
      );
    }

    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const userData = await userRes.json();

    const email = userData.email;
    const name = userData.name || (email ? email.split('@')[0] : 'Collector');
    const avatar = userData.picture || '';

    // Require verified email from Google (SEC-06)
    if (!email || userData.verified_email !== true) {
      return NextResponse.redirect(`${siteUrl}/login?error=EmailNotVerified`);
    }

    const existingUser = await findUserByEmail(email);

    // Disallow silent auto-linking OAuth onto existing credentials accounts (SEC-06)
    if (existingUser && existingUser.provider !== 'google') {
      return NextResponse.redirect(
        `${siteUrl}/login?error=PasswordLoginRequired`
      );
    }

    const user = await findOrCreateOAuthUser({
      email,
      name,
      avatar,
      provider: 'google',
      defaultRole: role,
    });

    if (!existingUser) {
      try {
        await sendWelcomeEmail(user.email, user.name);
      } catch (err) {
        console.error('[Google OAuth] Welcome email error:', err);
      }
    }

    const token = signJwt({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      avatar: user.avatar,
      provider: user.provider,
    });

    const hostname = new URL(siteUrl).hostname;
    const cookieDomain = hostname.endsWith('goatednation.com') ? '.goatednation.com' : undefined;

    const redirectResponse = NextResponse.redirect(`${siteUrl}${redirectTo}`);
    redirectResponse.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    redirectResponse.cookies.set('oauth_nonce', '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      ...(cookieDomain ? { domain: cookieDomain } : {}),
      maxAge: 0,
    });
    redirectResponse.cookies.set('auth_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      ...(cookieDomain ? { domain: cookieDomain } : {}),
      maxAge: 7 * 24 * 60 * 60,
    });

    return redirectResponse;
  } catch (err) {
    console.error('[OAuth Callback] Exception:', err);
    return NextResponse.redirect(`${siteUrl}/login?error=OAuthAuthenticationFailed`);
  }
}
