import { NextRequest, NextResponse } from 'next/server';
import { saveNewsletterSubscriber } from '../../../lib/db/neon';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid email address.' },
        { status: 400 }
      );
    }

    await saveNewsletterSubscriber(email);
    return NextResponse.json({ success: true, message: 'Subscribed to Syndicate drops.' });
  } catch (error) {
    console.error('[Newsletter API] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to subscribe.' },
      { status: 500 }
    );
  }
}
