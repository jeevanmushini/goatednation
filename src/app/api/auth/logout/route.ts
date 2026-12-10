import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const response = NextResponse.json({
    success: true,
    message: 'Signed out successfully.',
  });

  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').split(':')[0].toLowerCase();
  const clearDomains: Array<string | undefined> = [undefined];
  if (host.endsWith('goatednation.com')) {
    clearDomains.push('.goatednation.com');
  }

  // Clear both auth cookies across host-only and shared domain scopes
  for (const name of ['auth_token', 'gn_auth_token']) {
    for (const domain of clearDomains) {
      response.cookies.set({
        name,
        value: '',
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        ...(domain ? { domain } : {}),
        maxAge: 0,
      });
    }
  }

  return response;
}

