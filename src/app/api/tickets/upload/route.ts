import { NextRequest, NextResponse } from 'next/server';
import { uploadToCloudinary, isCloudinaryConfigured } from '@/lib/cloudinary';
import { extractBearerOrCookieToken } from '@/lib/auth/adminAuth';
import { verifyJwt } from '@/lib/auth/jwt';

const ALLOWED_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
];

const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

// Simple in-memory sliding window rate limiter for guest ticket uploads (max 10 uploads per IP per 10 min)
const uploadRateMap = new Map<string, { count: number; resetAt: number }>();

function hasValidImageMagicBytes(buf: Buffer, mimeType: string): boolean {
  if (buf.length < 12) return false;
  // JPEG: FF D8 FF
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (mimeType === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  // WEBP: RIFF....WEBP
  if (mimeType === 'image/webp') {
    return (
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  // AVIF: ....ftypavif or ....ftypavis
  if (mimeType === 'image/avif') {
    return buf.toString('ascii', 4, 8) === 'ftyp';
  }
  return false;
}

export async function POST(req: NextRequest) {
  try {
    // Rate-limit & optional auth check (SEC-03)
    const token = extractBearerOrCookieToken(req);
    const session = token ? verifyJwt(token) : null;
    if (!session) {
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
      const now = Date.now();
      const entry = uploadRateMap.get(ip);
      if (entry && entry.resetAt > now) {
        if (entry.count >= 10) {
          return NextResponse.json(
            { success: false, error: 'Too many uploads. Please try again later.' },
            { status: 429 }
          );
        }
        entry.count += 1;
      } else {
        uploadRateMap.set(ip, { count: 1, resetAt: now + 10 * 60 * 1000 });
      }
    }

    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      return NextResponse.json(
        { success: false, error: 'No file provided.' },
        { status: 400 }
      );
    }

    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json(
        { success: false, error: 'Only image files (JPG, PNG, WEBP, AVIF) are accepted.' },
        { status: 400 }
      );
    }

    if (file.size > MAX_SIZE_BYTES) {
      return NextResponse.json(
        { success: false, error: 'File size exceeds maximum 10MB limit.' },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (!hasValidImageMagicBytes(buffer, file.type)) {
      return NextResponse.json(
        { success: false, error: 'File content does not match the declared image format.' },
        { status: 400 }
      );
    }

    if (!isCloudinaryConfigured()) {
      return NextResponse.json(
        { success: false, error: 'Media upload service is temporarily unavailable (Cloudinary not configured).' },
        { status: 503 }
      );
    }

    const cloudinaryRes = await uploadToCloudinary(buffer, file.type, 'tickets', file.name);
    const url = typeof cloudinaryRes === 'string' ? cloudinaryRes : (cloudinaryRes as { url: string }).url;

    return NextResponse.json({
      success: true,
      url,
    });
  } catch (err) {
    console.error('[Ticket Upload] Error:', err);
    return NextResponse.json(
      { success: false, error: 'Failed to process attachment upload.' },
      { status: 500 }
    );
  }
}
