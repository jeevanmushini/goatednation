import { NextRequest, NextResponse } from 'next/server';
import { getReviewsFromNeon, addReviewToNeon, getUserOrdersFromNeon, ReviewRecord } from '../../../lib/db/neon';
import { verifyJwt } from '../../../lib/auth/jwt';
import { extractBearerOrCookieToken } from '../../../lib/auth/adminAuth';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const productId = searchParams.get('productId');

    if (!productId) {
      return NextResponse.json({ success: false, error: 'Product ID required' }, { status: 400 });
    }

    const reviews = (await getReviewsFromNeon(productId)) || [];
    const sanitized = reviews.map((r) => {
      const rest = { ...r };
      delete rest.authorEmail;
      return rest;
    });
    return NextResponse.json({ success: true, reviews: sanitized });
  } catch (error: unknown) {
    console.error('[Reviews API] Error:', error);
    return NextResponse.json({ success: false, error: 'Failed to fetch reviews' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { productId, authorName, authorEmail, rating, title, comment, fitFeedback } = body;

    if (!productId || !authorName || !rating || !title || !comment) {
      return NextResponse.json(
        { success: false, error: 'Missing required review fields' },
        { status: 400 }
      );
    }

    // Server-side verifiedPurchase check against app_orders for authenticated user (SEC-08)
    const token = extractBearerOrCookieToken(req);
    const session = token ? verifyJwt(token) : null;
    let verifiedPurchase = false;
    if (session?.email) {
      const orders = await getUserOrdersFromNeon(session.email);
      verifiedPurchase = orders.some(
        (o) =>
          ['PAID', 'CONFIRMED', 'DELIVERED'].includes(o.status) &&
          Array.isArray(o.items) &&
          o.items.some((item: unknown) => {
            const rec = item as Record<string, unknown>;
            return rec.productId === productId || rec.id === productId || String(rec.sku || '').startsWith(`${productId}-`);
          })
      );
    }

    const newReview: ReviewRecord = {
      id: `rev_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      productId,
      authorName: authorName.trim(),
      authorEmail: session?.email || authorEmail?.trim() || undefined,
      rating: Math.min(5, Math.max(1, Number(rating) || 5)),
      title: title.trim(),
      comment: comment.trim(),
      fitFeedback: fitFeedback || 'TRUE_TO_SIZE',
      verifiedPurchase,
      createdAt: new Date().toISOString(),
    };

    const saved = await addReviewToNeon(newReview);
    if (!saved) {
      return NextResponse.json(
        { success: false, error: 'Failed to save review to database' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, review: newReview });
  } catch (error: unknown) {
    console.error('[Reviews API POST] Error:', error);
    return NextResponse.json({ success: false, error: 'Failed to submit review' }, { status: 500 });
  }
}
