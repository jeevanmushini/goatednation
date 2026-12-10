import { NextRequest, NextResponse } from 'next/server';
import { authenticateCredentials } from '../../../../lib/auth/userDb';
import { signJwt } from '../../../../lib/auth/jwt';
import { checkRateLimit, getClientIpFromHeaders } from '../../../../lib/db/neon';

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIpFromHeaders(req.headers);
    const body = await req.json();
    const { email, password } = body;

    if (!email || !password) {
      return NextResponse.json(
        { success: false, error: 'Email and password are required.' },
        { status: 400 }
      );
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const ipLimit = await checkRateLimit(`auth:login:ip:${ip}`, 20, 300);
    const emailLimit = await checkRateLimit(`auth:login:email:${normalizedEmail}`, 10, 300);
    if (!ipLimit.allowed || !emailLimit.allowed) {
      const retryAfter = Math.max(ipLimit.retryAfterSeconds, emailLimit.retryAfterSeconds);
      return NextResponse.json(
        { success: false, error: 'Too many login attempts. Please try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }

    const authResult = await authenticateCredentials(email, password);
    if (!authResult.success || !authResult.user) {
      return NextResponse.json(
        { success: false, error: authResult.error || 'Authentication failed.' },
        { status: 401 }
      );
    }

    const user = authResult.user;
    const token = signJwt({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      avatar: user.avatar,
      provider: user.provider,
    });

    const response = NextResponse.json({
      success: true,
      user,
      token,
      message: `Signed in successfully as ${user.role}.`,
    });

    // Set secure HTTP-only cookie
    response.cookies.set({
      name: 'auth_token',
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 3600, // 7 days
    });

    return response;
  } catch (error: unknown) {
    console.error('[Auth Login] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Unable to process login request right now.' },
      { status: 500 }
    );
  }
}

