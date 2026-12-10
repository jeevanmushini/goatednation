import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const JWT_SECRET =
  process.env.JWT_SECRET ||
  (process.env.NODE_ENV === 'production'
    ? ''
    : 'goated-nation-tokyo-jwt-super-secret-key-2026-secure');

async function verifyEdgeJwt(token: string): Promise<{ role?: string; exp?: number } | null> {
  if (!token || !JWT_SECRET) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(JWT_SECRET),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const sigBytes = Uint8Array.from(
      atob(sigB64.replace(/-/g, '+').replace(/_/g, '/').padEnd(sigB64.length + ((4 - (sigB64.length % 4)) % 4), '=')),
      (c) => c.charCodeAt(0)
    );

    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes,
      encoder.encode(`${headerB64}.${payloadB64}`)
    );
    if (!valid) return null;

    const header = JSON.parse(
      atob(
        headerB64.replace(/-/g, '+').replace(/_/g, '/').padEnd(headerB64.length + ((4 - (headerB64.length % 4)) % 4), '=')
      )
    ) as { alg?: string };
    if (header.alg !== 'HS256') return null;

    const payloadJson = atob(
      payloadB64.replace(/-/g, '+').replace(/_/g, '/').padEnd(payloadB64.length + ((4 - (payloadB64.length % 4)) % 4), '=')
    );
    const payload = JSON.parse(payloadJson) as { role?: string; exp?: number };
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const attachSecurityHeaders = (res: NextResponse) => {
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('X-Frame-Options', 'SAMEORIGIN');
    res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.headers.set(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://res.cloudinary.com https://cdn.shopify.com https://images.unsplash.com https://lh3.googleusercontent.com https://zenin.co.in https://www.zenin.co.in; connect-src 'self' https://api.razorpay.com https://lumberjack.razorpay.com; font-src 'self' data:; frame-src 'self' https://api.razorpay.com;"
    );
    return res;
  };

  // 1. Admin route protection at the edge with cryptographic JWT verification (SEC-05)
  if (pathname.startsWith('/admin')) {
    const token =
      request.cookies.get('auth_token')?.value ||
      request.cookies.get('gn_auth_token')?.value;

    const payload = token ? await verifyEdgeJwt(token) : null;
    if (!payload || payload.role !== 'ADMIN') {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('redirect', pathname);
      return attachSecurityHeaders(NextResponse.redirect(loginUrl));
    }
  }

  // 2. CORS and Security Headers for API routes
  if (pathname.startsWith('/api')) {
    const origin = request.headers.get('origin');
    const allowedOrigins = [
      process.env.NEXT_PUBLIC_SITE_URL,
      process.env.SITE_URL,
      'http://localhost:3000',
    ].filter(Boolean) as string[];

    if (request.method === 'OPTIONS') {
      const response = new NextResponse(null, { status: 204 });
      if (origin && (allowedOrigins.includes(origin) || process.env.NODE_ENV !== 'production')) {
        response.headers.set('Access-Control-Allow-Origin', origin);
      }
      response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      response.headers.set(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, x-razorpay-signature, x-shiprocket-hmac'
      );
      response.headers.set('Access-Control-Allow-Credentials', 'true');
      return attachSecurityHeaders(response);
    }

    const response = NextResponse.next();
    if (origin && (allowedOrigins.includes(origin) || process.env.NODE_ENV !== 'production')) {
      response.headers.set('Access-Control-Allow-Origin', origin);
      response.headers.set('Access-Control-Allow-Credentials', 'true');
    }
    return attachSecurityHeaders(response);
  }

  return attachSecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)'],
};
