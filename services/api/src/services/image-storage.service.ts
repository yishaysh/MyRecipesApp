import crypto from 'node:crypto';

export type SupportedRasterMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ImageUploadOptions {
  mimeType?: string;
  folder?: string;
  publicIdHint?: string;
}

export interface PermanentImageStorageProvider {
  readonly name: string;
  isConfigured(): boolean;
  isPermanentUrl(url: string | null | undefined): boolean;
  upload(buffer: Buffer, opts?: ImageUploadOptions): Promise<string>;
}

export class MissingCloudinaryConfigError extends Error {
  public readonly missingVars: string[];

  constructor(missingVars: string[]) {
    super(`Missing required Cloudinary configuration environment variables: ${missingVars.join(', ')}`);
    this.name = 'MissingCloudinaryConfigError';
    this.missingVars = missingVars;
  }
}

const DEFAULT_COVER_FOLDER = 'myrecipes/covers';
const DEFAULT_UPLOAD_TRANSFORMATION = 'w_1200,c_limit,q_auto:good';
const MAX_COVER_DOWNLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 6000;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SOCIAL_CDN_HOST_FRAGMENTS = [
  'cdninstagram.com',
  'fbcdn.net',
  'tiktokcdn',
  'instagram.com',
  'ibyteimg.com',
  'byteoversea.com',
  'muscdn.com',
  'tiktokv.com',
];

/**
 * Validates raw image bytes by inspecting magic bytes.
 * Supports only JPEG, PNG, and WebP raster formats.
 */
export function validateRasterImageMagicBytes(buf: Buffer): SupportedRasterMimeType | null {
  if (!Buffer.isBuffer(buf)) return null;

  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: "RIFF" (0..3) and "WEBP" (8..11)
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Returns true if the URL points to an ephemeral social media CDN host
 * (Instagram, Facebook, TikTok, ByteDance) that expires or blocks hotlinking.
 */
export function isSocialCdnImageUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;

  let hostname = '';
  try {
    hostname = new URL(trimmed).hostname.toLowerCase();
  } catch {
    hostname = trimmed.toLowerCase();
  }

  return SOCIAL_CDN_HOST_FRAGMENTS.some((fragment) => hostname.includes(fragment));
}

/**
 * Returns true for permanent image URLs (Cloudinary or first-party /api/v1/media/custom/...).
 * Returns false for social CDN URLs, empty strings, or placeholder/untrusted URLs.
 */
export function isPermanentImageUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (isSocialCdnImageUrl(trimmed)) return false;

  if (trimmed.startsWith('/api/v1/media/custom/') && trimmed.length > '/api/v1/media/custom/'.length) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === 'res.cloudinary.com' || host.endsWith('.res.cloudinary.com');
  } catch {
    return false;
  }
}

function sanitizePublicIdHint(hint: string | undefined): string | undefined {
  if (!hint || typeof hint !== 'string') return undefined;
  const cleaned = hint.trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  return cleaned || undefined;
}

function getExtensionForMime(mimeType: string | undefined): string {
  switch (mimeType) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
    default:
      return 'webp';
  }
}

export class CloudinaryImageStorageProvider implements PermanentImageStorageProvider {
  public readonly name = 'cloudinary';

  private readConfig(): {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
    missing: string[];
  } {
    const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
    const apiKey = String(process.env.CLOUDINARY_API_KEY || '').trim();
    const apiSecret = String(process.env.CLOUDINARY_API_SECRET || '').trim();

    const missing: string[] = [];
    if (!cloudName) missing.push('CLOUDINARY_CLOUD_NAME');
    if (!apiKey) missing.push('CLOUDINARY_API_KEY');
    if (!apiSecret) missing.push('CLOUDINARY_API_SECRET');

    return { cloudName, apiKey, apiSecret, missing };
  }

  public isConfigured(): boolean {
    return this.readConfig().missing.length === 0;
  }

  public isPermanentUrl(url: string | null | undefined): boolean {
    return isPermanentImageUrl(url);
  }

  public async upload(buffer: Buffer, opts?: ImageUploadOptions): Promise<string> {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error('Cannot upload an empty image buffer');
    }

    const { cloudName, apiKey, apiSecret, missing } = this.readConfig();
    if (missing.length > 0) {
      throw new MissingCloudinaryConfigError(missing);
    }

    const folder = String(opts?.folder || DEFAULT_COVER_FOLDER).trim() || DEFAULT_COVER_FOLDER;
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = sanitizePublicIdHint(opts?.publicIdHint);
    const mimeType = opts?.mimeType || 'image/webp';
    const ext = getExtensionForMime(mimeType);

    const signParams: Record<string, string> = {
      folder,
      format: 'webp',
      timestamp: String(timestamp),
      transformation: DEFAULT_UPLOAD_TRANSFORMATION,
    };
    if (publicId) {
      signParams.public_id = publicId;
    }

    const paramString = Object.keys(signParams)
      .sort()
      .map((key) => `${key}=${signParams[key]}`)
      .join('&');

    const signature = crypto
      .createHash('sha1')
      .update(`${paramString}${apiSecret}`)
      .digest('hex');

    const formData = new FormData();
    formData.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), `upload.${ext}`);
    formData.append('api_key', apiKey);
    formData.append('timestamp', signParams.timestamp);
    formData.append('signature', signature);
    formData.append('folder', signParams.folder);
    formData.append('format', signParams.format);
    formData.append('transformation', signParams.transformation);
    if (publicId) {
      formData.append('public_id', publicId);
    }

    const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`;
    const response = await fetch(endpoint, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      throw new Error(
        `Cloudinary upload failed (${response.status}): ${errorBody.slice(0, 200) || response.statusText}`
      );
    }

    const data = (await response.json()) as { secure_url?: unknown };
    if (typeof data?.secure_url !== 'string' || !data.secure_url.startsWith('https://')) {
      throw new Error('Cloudinary upload response did not contain a valid secure_url');
    }

    return data.secure_url;
  }
}

let activeProvider: PermanentImageStorageProvider = new CloudinaryImageStorageProvider();

export function getImageStorageProvider(): PermanentImageStorageProvider {
  return activeProvider;
}

export function setImageStorageProviderForTests(provider: PermanentImageStorageProvider | null): void {
  activeProvider = provider ?? new CloudinaryImageStorageProvider();
}

/**
 * Downloads an upstream cover image URL (up to 5 MB), verifies its raster magic bytes,
 * and persists it via the configured PermanentImageStorageProvider.
 * Returns the permanent URL, or null on invalid URL, unconfigured storage, or upstream failure.
 */
export async function downloadAndPersistCoverImage(
  imageUrl: string,
  opts?: { folder?: string; timeoutMs?: number }
): Promise<string | null> {
  if (!imageUrl || typeof imageUrl !== 'string') return null;
  const trimmedUrl = imageUrl.trim();
  if (!trimmedUrl) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const provider = getImageStorageProvider();
  if (!provider.isConfigured()) {
    return null;
  }

  const timeoutMs = opts?.timeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(trimmedUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5',
      },
    });

    if (!response.ok) {
      return null;
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_COVER_DOWNLOAD_BYTES) {
        return null;
      }
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_COVER_DOWNLOAD_BYTES) {
      return null;
    }

    const buffer = Buffer.from(arrayBuffer);
    const detectedMime = validateRasterImageMagicBytes(buffer);
    if (!detectedMime) {
      return null;
    }

    return await provider.upload(buffer, {
      mimeType: detectedMime,
      folder: opts?.folder ?? DEFAULT_COVER_FOLDER,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
