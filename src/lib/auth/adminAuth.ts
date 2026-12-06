import { NextRequest, NextResponse } from 'next/server';
import { verifyJwt } from './jwt';
import { findUserByEmail } from './userDb';
import { JwtPayload, User } from '../../types/auth';

export type AdminAuthResult =
  | { authorized: true; payload: JwtPayload; user: Omit<User, 'passwordHash' | 'salt'> }
  | { authorized: false; response: NextResponse };

export function extractBearerOrCookieToken(req: NextRequest): string | null {
  const authCookie =
    req.cookies.get('auth_token')?.value || req.cookies.get('gn_auth_token')?.value;
  const authHeader = req.headers.get('authorization');
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  return authCookie || bearer || null;
}

/**
 * Verifies JWT signature AND re-checks current role in app_users (SEC-05).
 */
export async function requireAdmin(req: NextRequest): Promise<AdminAuthResult> {
  const token = extractBearerOrCookieToken(req);
  if (!token) {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: 'Unauthorized. Authentication required.' },
        { status: 401 }
      ),
    };
  }

  const payload = verifyJwt(token);
  if (!payload) {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: 'Unauthorized. Invalid or expired session.' },
        { status: 401 }
      ),
    };
  }

  const dbUser = await findUserByEmail(payload.email);
  if (!dbUser || dbUser.role !== 'ADMIN') {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: 'Forbidden. Administrator privileges required.' },
        { status: 403 }
      ),
    };
  }

  const { passwordHash: _ph, salt: _s, ...safeUser } = dbUser;
  return { authorized: true, payload, user: safeUser };
}

/**
 * Verifies JWT signature for any authenticated user.
 */
export function requireAuth(req: NextRequest): {
  authorized: true;
  payload: JwtPayload;
} | {
  authorized: false;
  response: NextResponse;
} {
  const token = extractBearerOrCookieToken(req);
  if (!token) {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: 'Unauthorized. Authentication required.' },
        { status: 401 }
      ),
    };
  }
  const payload = verifyJwt(token);
  if (!payload) {
    return {
      authorized: false,
      response: NextResponse.json(
        { success: false, error: 'Unauthorized. Invalid or expired session.' },
        { status: 401 }
      ),
    };
  }
  return { authorized: true, payload };
}
