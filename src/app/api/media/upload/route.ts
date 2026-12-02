import { NextRequest, NextResponse } from 'next/server';
import { writeFile, mkdir } from 'fs/promises';
import { existsSync } from 'fs';
import path from 'path';
import { uploadToCloudinary, isCloudinaryConfigured } from '../../../../lib/cloudinary';
import { requireAdmin } from '../../../../lib/auth/adminAuth';

// Allowed MIME types and extensions (SVG disallowed to prevent stored XSS)
const ALLOWED_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
];

const MAX_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.authorized) {
      return auth.response;
    }

    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    const category = (formData.get('category') as string) || 'products';

    if (!file) {
      return NextResponse.json(
        { success: false, error: 'No file provided in request body.' },
        { status: 400 }
      );
    }

    // --- Validate MIME type ---
    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json(
        {
          success: false,
          error: `Invalid file type: ${file.type}. Allowed: JPEG, PNG, WebP, AVIF, GIF, SVG.`,
        },
        { status: 422 }
      );
    }

    // --- Validate file size ---
    if (file.size > MAX_SIZE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error: `File too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum size is 10 MB.`,
        },
        { status: 422 }
      );
    }

    // --- Sanitize filename ---
    const originalName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const ext = path.extname(originalName) || '.jpg';
    const baseName = path.basename(originalName, ext);
    const timestamp = Date.now();
    const safeFileName = `${timestamp}-${baseName}${ext}`.toLowerCase();

    // --- Prepare buffer and verify image magic bytes ---
    const buffer = Buffer.from(await file.arrayBuffer());
    const hasValidImageSignature = (buf: Buffer): boolean => {
      if (buf.length < 12) return false;
      // JPEG: FF D8 FF
      if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;
      // PNG: 89 50 4E 47
      if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true;
      // GIF: GIF87a / GIF89a
      if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return true;
      // WebP: RIFF....WEBP
      if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return true;
      // AVIF: ....ftypavif / ftypmif1
      const ftyp = buf.subarray(4, 12).toString('ascii');
      if (ftyp.startsWith('ftyp') && (ftyp.includes('avif') || ftyp.includes('mif1'))) return true;
      return false;
    };

    if (!hasValidImageSignature(buffer)) {
      return NextResponse.json(
        { success: false, error: 'Uploaded file does not match a supported image format.' },
        { status: 422 }
      );
    }
    let publicUrl = '';
    let storageProvider = 'local';

    // 1. Primary Cloud Strategy: Cloudinary Global CDN
    if (isCloudinaryConfigured()) {
      try {
        const cloudResult = await uploadToCloudinary(buffer, file.type, category, safeFileName);
        publicUrl = cloudResult.url;
        storageProvider = 'cloudinary';
      } catch (cloudErr) {
        console.warn('[Media Upload] Cloudinary upload failed, falling back:', cloudErr);
      }
    }

    // 2. Secondary Strategy: Write to local disk if Cloudinary not configured or failed
    if (!publicUrl) {
      try {
        // Attempt writing to public/uploads (local development or writable disk)
        const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
        if (!existsSync(uploadsDir)) {
          await mkdir(uploadsDir, { recursive: true });
        }

        const filePath = path.join(uploadsDir, safeFileName);
        await writeFile(filePath, buffer);
        publicUrl = `/uploads/${safeFileName}`;
        storageProvider = 'disk';
      } catch (diskError) {
        // 3. Fallback to inline Base64 Data URL for serverless/read-only runtimes
        console.warn(
          '[Media Upload] Local filesystem read-only. Falling back to base64 Data URL:',
          diskError
        );
        publicUrl = `data:${file.type};base64,${buffer.toString('base64')}`;
        storageProvider = 'data-url';
      }
    }

    const sizeKb = (file.size / 1024).toFixed(0);
    const sizeLabel = file.size > 1024 * 1024
      ? `${(file.size / 1024 / 1024).toFixed(1)} MB`
      : `${sizeKb} KB`;

    return NextResponse.json({
      success: true,
      url: publicUrl,
      name: baseName + ext,
      originalName: file.name,
      size: sizeLabel,
      category,
      mimeType: file.type,
      storageProvider,
    });
  } catch (error) {
    console.error('[Media Upload] Error:', error);
    const errorMessage =
      process.env.NODE_ENV === 'production'
        ? 'Internal server error while uploading file.'
        : error instanceof Error
        ? error.message
        : 'Internal server error while uploading file.';
    return NextResponse.json(
      {
        success: false,
        error: errorMessage,
      },
      { status: 500 }
    );
  }
}

