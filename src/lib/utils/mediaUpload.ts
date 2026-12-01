import { compressImage } from './imageCompressor';

export type MediaCategory = 'products' | 'banners' | 'categories' | 'editorial';

export interface UploadedImageResult {
  url: string;
  name: string;
  sizeLabel: string;
}

/**
 * Formats an image source URL into a clean UI-friendly label without exposing raw Cloudinary links.
 */
export function formatMediaDisplayLabel(url: string, fallbackName?: string): string {
  if (!url) return 'No image selected';
  if (fallbackName) return fallbackName;
  if (url.startsWith('data:')) return 'Compressed Image (Ready)';
  if (url.includes('res.cloudinary.com')) {
    const cleanPart = url.split('?')[0].split('/').pop() || '';
    return cleanPart ? `Uploaded: ${decodeURIComponent(cleanPart)}` : 'Uploaded Image (Active)';
  }
  if (url.startsWith('/uploads/')) {
    return url.replace('/uploads/', '');
  }
  const tail = url.split('?')[0].split('/').pop();
  return tail || 'External Image';
}

/**
 * Compresses and uploads an image file to `/api/media/upload`, with compressed data-URL fallback.
 */
export async function uploadAdminImageFile(
  file: File,
  category: MediaCategory = 'products',
  onProgress?: (percent: number) => void
): Promise<UploadedImageResult> {
  const allowed = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/avif',
    'image/gif',
    'image/svg+xml',
  ];
  if (!allowed.includes(file.type)) {
    throw new Error('Invalid format. Use JPG, PNG, WebP, AVIF, GIF, or SVG.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('File exceeds 10MB limit.');
  }

  let uploadTargetFile = file;
  let fallbackDataUrl = '';

  try {
    onProgress?.(15);
    const compressed = await compressImage(file, {
      maxWidth: 1200,
      maxHeight: 1200,
      quality: 0.82,
    });
    uploadTargetFile = compressed.file;
    fallbackDataUrl = compressed.dataUrl;
    onProgress?.(35);
  } catch (compErr) {
    console.warn('[mediaUpload] Compression skipped, using original:', compErr);
  }

  const formData = new FormData();
  formData.append('file', uploadTargetFile);
  formData.append('category', category);

  let uploadedUrl = '';
  try {
    uploadedUrl = await new Promise<string>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onProgress?.(35 + Math.round((e.loaded / e.total) * 55));
        }
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const res = JSON.parse(xhr.responseText);
            if (res.success && res.url) resolve(res.url);
            else reject(new Error(res.error || 'Upload failed'));
          } catch {
            reject(new Error('Invalid server response'));
          }
        } else {
          reject(new Error(`Server error: HTTP ${xhr.status}`));
        }
      };
      xhr.onerror = () => reject(new Error('Network error'));
      xhr.open('POST', '/api/media/upload');
      xhr.withCredentials = true;
      xhr.send(formData);
    });
  } catch (serverErr) {
    console.warn('[mediaUpload] Server upload fallback engaged:', serverErr);
    if (fallbackDataUrl) {
      uploadedUrl = fallbackDataUrl;
    } else {
      uploadedUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('Failed to process image buffer'));
        };
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.readAsDataURL(uploadTargetFile);
      });
    }
  }

  onProgress?.(100);
  const targetSize = uploadTargetFile.size;
  const sizeLabel =
    targetSize > 1024 * 1024
      ? `${(targetSize / 1024 / 1024).toFixed(1)} MB`
      : `${Math.round(targetSize / 1024)} KB`;

  return {
    url: uploadedUrl,
    name: uploadTargetFile.name,
    sizeLabel,
  };
}
