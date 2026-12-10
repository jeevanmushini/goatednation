import { NextRequest, NextResponse } from 'next/server';
import { verifyJwt } from '@/lib/auth/jwt';
import {
  createTicketInNeon,
  getTicketsForUserFromNeon,
  checkRateLimit,
  getClientIpFromHeaders,
} from '@/lib/db/neon';
import { sendTicketCreatedEmail } from '@/lib/email/mailer';
import { generateTicketAccessToken } from '@/lib/ticketSecurity';
import { Ticket, TicketCategory, TicketPriority } from '@/types/ticket';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      customerName,
      customerEmail,
      customerPhone,
      orderId,
      category,
      subject,
      initialMessage,
      attachments = [],
      telemetry = {},
      exchangeDetails = {},
      paymentDetails = {},
    } = body;

    if (!customerName || !customerEmail || !category || !subject || !initialMessage) {
      return NextResponse.json(
        { success: false, error: 'Name, email, category, subject, and message are required.' },
        { status: 400 }
      );
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(customerEmail.trim())) {
      return NextResponse.json(
        { success: false, error: 'Please provide a valid email address.' },
        { status: 400 }
      );
    }

    const ip = getClientIpFromHeaders(req.headers);
    const normalizedEmail = customerEmail.toLowerCase().trim();
    const ipLimit = await checkRateLimit(`tickets:create:ip:${ip}`, 8, 600);
    const emailLimit = await checkRateLimit(`tickets:create:email:${normalizedEmail}`, 5, 600);
    if (!ipLimit.allowed || !emailLimit.allowed) {
      return NextResponse.json(
        { success: false, error: 'Too many support requests submitted. Please wait a few minutes.' },
        { status: 429 }
      );
    }

    const safeAttachments = Array.isArray(attachments)
      ? attachments
          .filter((u): u is string => typeof u === 'string' && /^https:\/\//i.test(u.trim()))
          .slice(0, 6)
      : [];

    // Auto-priority classification based on specification table
    let priority: TicketPriority = 'MEDIUM';
    if (category === 'PAYMENT_ISSUE' || category === 'CANCEL_ORDER') {
      priority = 'URGENT';
    } else if (category === 'DEFECT_DAMAGE' || category === 'RETURN_REFUND' || category === 'WEBSITE_BUG') {
      priority = 'HIGH';
    } else if (category === 'BULK_GENERAL') {
      priority = 'LOW';
    }

    const id = `tick_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`;
    const ticketNumber = `#GN-TK-${Date.now().toString(36).slice(-4).toUpperCase()}${Math.floor(10 + Math.random() * 90)}`;

    const newTicket: Ticket = {
      id,
      ticketNumber,
      customerName: customerName.trim(),
      customerEmail: customerEmail.toLowerCase().trim(),
      customerPhone: customerPhone ? String(customerPhone).trim() : undefined,
      orderId: orderId ? String(orderId).trim() : undefined,
      category: category as TicketCategory,
      priority,
      status: 'OPEN',
      subject: subject.trim(),
      initialMessage: initialMessage.trim(),
      attachments: safeAttachments,
      telemetry: telemetry || {},
      exchangeDetails: exchangeDetails || {},
      paymentDetails: paymentDetails || {},
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const created = await createTicketInNeon(newTicket);
    if (!created) {
      return NextResponse.json(
        { success: false, error: 'Failed to record ticket in database.' },
        { status: 500 }
      );
    }

    // Dispatch Ticket Created notification email
    try {
      await sendTicketCreatedEmail(newTicket);
    } catch (err) {
      console.warn('[Tickets API] Email dispatch notice:', err);
    }

    const accessToken = generateTicketAccessToken(newTicket.id, newTicket.customerEmail);

    return NextResponse.json({
      success: true,
      ticket: newTicket,
      token: accessToken,
      message: `Support ticket ${newTicket.ticketNumber} created successfully.`,
    });
  } catch (error: unknown) {
    console.error('[Tickets API POST] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create support ticket.' },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const token =
      req.cookies.get('auth_token')?.value ||
      req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Authentication required to view support tickets.' },
        { status: 401 }
      );
    }

    const payload = verifyJwt(token);
    if (!payload || !payload.email) {
      return NextResponse.json(
        { success: false, error: 'Invalid or expired session.' },
        { status: 401 }
      );
    }

    const tickets = await getTicketsForUserFromNeon(payload.email);

    return NextResponse.json({
      success: true,
      tickets,
    });
  } catch (error: unknown) {
    console.error('[Tickets API GET] Error:', error);
    const errMessage = error instanceof Error ? error.message : 'Internal server error';
    return NextResponse.json(
      { success: false, error: errMessage },
      { status: 500 }
    );
  }
}
