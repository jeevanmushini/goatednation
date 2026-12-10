import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '../../../../lib/auth/adminAuth';
import { getUsersFromNeon } from '../../../../lib/db/neon';
import { sendNewDropEmail } from '../../../../lib/email/mailer';
import { UserRecord } from '../../../../types/auth';

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) return auth.response;

    // 2. Parse broadcast payload
    const body = await req.json();
    const { dropTitle, tagline, description, bannerUrl, dropUrl, recipients } = body;

    if (!dropTitle) {
      return NextResponse.json(
        { success: false, error: 'Drop title is required.' },
        { status: 400 }
      );
    }

    let targetEmails: string[] = [];

    if (Array.isArray(recipients) && recipients.length > 0) {
      targetEmails = recipients;
    } else {
      // Load registered customers who have not opted out of drop alerts
      const users = await getUsersFromNeon<
        UserRecord & { notificationPrefs?: { newDrops?: boolean; promotions?: boolean } }
      >();
      targetEmails = users
        .filter((u) => u.notificationPrefs?.newDrops !== false)
        .map((u) => u.email)
        .filter((email): email is string => Boolean(email && email.includes('@')));
    }

    if (targetEmails.length === 0) {
      return NextResponse.json({
        success: true,
        count: 0,
        message: 'No recipients found to dispatch drop announcement.',
      });
    }

    // 3. Dispatch drop announcement emails in awaited batches so serverless runtime completes delivery
    const results = await Promise.allSettled(
      targetEmails.map((email) =>
        sendNewDropEmail({
          to: email,
          dropTitle,
          tagline,
          description,
          bannerUrl,
          dropUrl,
        })
      )
    );
    const successful = results.filter(
      (r) => r.status === 'fulfilled' && r.value?.success !== false
    ).length;
    console.log(`[Admin Broadcast] Dispatched drop announcement to ${successful}/${targetEmails.length} recipients.`);

    return NextResponse.json({
      success: true,
      count: successful,
      total: targetEmails.length,
      message: `Editorial drop announcement dispatched to ${successful} of ${targetEmails.length} opted-in collectors.`,
    });
  } catch (error: unknown) {
    console.error('[Admin Broadcast] Route error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to dispatch broadcast announcement.' },
      { status: 500 }
    );
  }
}
