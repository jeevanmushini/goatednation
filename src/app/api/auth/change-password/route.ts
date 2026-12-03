import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '../../../../lib/auth/adminAuth';
import { findUserByEmail } from '../../../../lib/auth/userDb';
import { verifyPassword, generateSalt, hashPassword } from '../../../../lib/auth/jwt';
import { updateUserPassword } from '../../../../lib/db/neon';

export async function POST(req: NextRequest) {
  const auth = requireAuth(req);
  if (!auth.authorized) return auth.response;

  try {
    const body = await req.json();
    const { currentPassword, newPassword } = body as {
      currentPassword?: string;
      newPassword?: string;
    };

    if (!newPassword || newPassword.length < 8 || !/[0-9]/.test(newPassword) || !/[a-zA-Z]/.test(newPassword)) {
      return NextResponse.json(
        {
          success: false,
          error: 'New password must be at least 8 characters long and include both letters and numbers.',
        },
        { status: 400 }
      );
    }

    const user = await findUserByEmail(auth.payload.email);
    if (!user) {
      return NextResponse.json({ success: false, error: 'Account not found.' }, { status: 404 });
    }

    // If user has credentials password, verify currentPassword (arg order: password, salt, hash)
    if (user.passwordHash && user.salt) {
      if (!currentPassword || !verifyPassword(currentPassword, user.salt, user.passwordHash)) {
        return NextResponse.json(
          { success: false, error: 'Current password is incorrect.' },
          { status: 401 }
        );
      }
    }

    const newSalt = generateSalt();
    const newHash = hashPassword(newPassword, newSalt);
    const updated = await updateUserPassword(user.email, newHash, newSalt);
    if (!updated) {
      return NextResponse.json(
        { success: false, error: 'Failed to update password in database.' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Password updated successfully.',
    });
  } catch (error) {
    console.error('[Change Password API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to update password.' },
      { status: 500 }
    );
  }
}
