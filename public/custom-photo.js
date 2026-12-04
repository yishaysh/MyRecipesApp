/**
 * Custom Recipe Photo Module
 * Dynamically loaded on demand (0 KB initial startup cost).
 * Zero external dependencies. Provides:
 * - Client-side EXIF-stripping image decode & resize (full <= 1200px / <= 200KB, thumb <= 320px / <= 40KB)
 * - Guest IndexedDB photo storage (myrecipes_custom_photos_v1) with object URL caching & orphan cleanup
 * - Signed-in upload & delete API helpers
 * - Compact RTL + Dark Mode + 360px mobile-safe bottom-sheet photo picker UI (CSP-safe)
 */

const MAX_INPUT_FILE_BYTES = 15 * 1024 * 1024;
const FULL_MAX_DIMENSION = 1200;
const FULL_TARGET_MAX_BYTES = 200 * 1024;
const FULL_QUALITY_STEPS = [0.8, 0.72, 0.62, 0.52];

const THUMB_MAX_DIMENSION = 320;
const THUMB_TARGET_MAX_BYTES = 40 * 1024;
const THUMB_QUALITY_STEPS = [0.7, 0.58, 0.48];

const IDB_NAME = 'myrecipes_custom_photos_v1';
const IDB_VERSION = 1;
const IDB_STORE = 'photos';
const IDB_RECIPE_INDEX = 'by_recipeId';

const STYLE_ELEMENT_ID = 'custom-photo-sheet-styles';
const BACKDROP_ELEMENT_ID = 'custom-photo-sheet-backdrop';

const ERR_INVALID_FILE = 'יש לבחור קובץ תמונה תקין (JPEG, PNG או WebP) עד 15MB';
const ERR_UPLOAD_FAILED = 'לא הצלחנו להעלות את התמונה, נסו שוב';
const ERR_DELETE_FAILED = 'לא הצלחנו להסיר את התמונה, נסו שוב';

const guestUrlCache = new Map();
let cachedDbPromise = null;
let cachedWebpSupport = null;
let activeSheetController = null;

/**
 * Checks whether the browser canvas supports WebP encoding.
 * @returns {boolean}
 */
function supportsCanvasWebp() {
  if (cachedWebpSupport !== null) return cachedWebpSupport;
  if (typeof document === 'undefined') {
    cachedWebpSupport = false;
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const dataUrl = canvas.toDataURL('image/webp');
    cachedWebpSupport = typeof dataUrl === 'string' && dataUrl.startsWith('data:image/webp');
  } catch {
    cachedWebpSupport = false;
  }
  return cachedWebpSupport;
}

/**
 * Decodes an image File with EXIF orientation applied when supported.
 * Falls back safely to HTMLImageElement + ObjectURL if createImageBitmap options are unsupported.
 * @param {File} file
 * @returns {Promise<{ source: ImageBitmap | HTMLImageElement, width: number, height: number, cleanup: () => void }>}
 */
async function decodeImageFile(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            try {
              bitmap.close();
            } catch {
              // Ignore close errors
            }
          }
        };
      }
      if (bitmap && typeof bitmap.close === 'function') {
        bitmap.close();
      }
    } catch {
      // Fallback below when imageOrientation option or format fails
    }
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height) {
        URL.revokeObjectURL(objectUrl);
        reject(new Error(ERR_INVALID_FILE));
        return;
      }
      resolve({
        source: img,
        width,
        height,
        cleanup: () => {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch {
            // Ignore revoke errors
          }
        }
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(ERR_INVALID_FILE));
    };
    img.src = objectUrl;
  });
}

/**
 * Computes resized dimensions capping the longest side to maxSide without upscaling.
 * @param {number} srcWidth
 * @param {number} srcHeight
 * @param {number} maxSide
 * @returns {{ width: number, height: number }}
 */
function computeTargetDimensions(srcWidth, srcHeight, maxSide) {
  const longest = Math.max(srcWidth, srcHeight);
  if (longest <= maxSide) {
    return { width: Math.round(srcWidth), height: Math.round(srcHeight) };
  }
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale))
  };
}

/**
 * Wraps canvas.toBlob in a Promise.
 * @param {HTMLCanvasElement} canvas
 * @param {string} mimeType
 * @param {number} quality
 * @returns {Promise<Blob | null>}
 */
function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob || null), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Renders a decoded image onto a detached canvas (stripping EXIF/GPS metadata)
 * and encodes it with adaptive quality stepping to meet targetMaxBytes.
 * @param {ImageBitmap | HTMLImageElement} source
 * @param {number} srcWidth
 * @param {number} srcHeight
 * @param {number} maxSide
 * @param {number[]} qualitySteps
 * @param {number} targetMaxBytes
 * @returns {Promise<{ blob: Blob, mimeType: string, width: number, height: number }>}
 */
async function renderAndEncodeVariant(source, srcWidth, srcHeight, maxSide, qualitySteps, targetMaxBytes) {
  const { width, height } = computeTargetDimensions(srcWidth, srcHeight, maxSide);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error(ERR_UPLOAD_FAILED);
  }

  const preferredMime = supportsCanvasWebp() ? 'image/webp' : 'image/jpeg';

  // Fill neutral cream background for JPEG so transparent PNGs do not turn black
  if (preferredMime === 'image/jpeg') {
    ctx.fillStyle = '#FAF8F4';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);

  let activeMime = preferredMime;
  let bestBlob = null;

  for (let i = 0; i < qualitySteps.length; i++) {
    const q = qualitySteps[i];
    let blob = await canvasToBlob(canvas, activeMime, q);

    // Fallback to JPEG if WebP encoding failed or silently returned PNG
    if ((!blob || (activeMime === 'image/webp' && blob.type !== 'image/webp')) && activeMime !== 'image/jpeg') {
      activeMime = 'image/jpeg';
      ctx.fillStyle = '#FAF8F4';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0, width, height);
      blob = await canvasToBlob(canvas, activeMime, q);
    }

    if (!blob) {
      throw new Error(ERR_UPLOAD_FAILED);
    }

    bestBlob = blob;
    if (blob.size <= targetMaxBytes) {
      break;
    }
  }

  // Release canvas backing store promptly
  canvas.width = 0;
  canvas.height = 0;

  return {
    blob: bestBlob,
    mimeType: bestBlob.type || activeMime,
    width,
    height
  };
}

/**
 * Converts a Blob into a raw Base64 string (without data URL prefix).
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error(ERR_UPLOAD_FAILED));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error(ERR_UPLOAD_FAILED));
    reader.readAsDataURL(blob);
  });
}

/**
 * Validates, EXIF-strips, resizes, and encodes a user-selected recipe photo file.
 * Produces a full variant (<= 1200px, target <= 250KB) and thumbnail variant (<= 320px, target <= 40KB).
 *
 * @param {File} file
 * @returns {Promise<{
 *   fullBlob: Blob,
 *   fullMimeType: string,
 *   fullBase64: string,
 *   thumbBlob: Blob,
 *   thumbMimeType: string,
 *   thumbBase64: string,
 *   width: number,
 *   height: number
 * }>}
 */
export async function processRecipePhotoFile(file) {
  const mime = file && typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  const size = file && typeof file.size === 'number' ? file.size : 0;

  if (!file || !mime.startsWith('image/') || mime === 'image/svg+xml' || size <= 0 || size > MAX_INPUT_FILE_BYTES) {
    throw new Error(ERR_INVALID_FILE);
  }

  const decoded = await decodeImageFile(file);
  try {
    const full = await renderAndEncodeVariant(
      decoded.source,
      decoded.width,
      decoded.height,
      FULL_MAX_DIMENSION,
      FULL_QUALITY_STEPS,
      FULL_TARGET_MAX_BYTES
    );
    const thumb = await renderAndEncodeVariant(
      decoded.source,
      decoded.width,
      decoded.height,
      THUMB_MAX_DIMENSION,
      THUMB_QUALITY_STEPS,
      THUMB_TARGET_MAX_BYTES
    );

    const [fullBase64, thumbBase64] = await Promise.all([
      blobToBase64(full.blob),
      blobToBase64(thumb.blob)
    ]);

    return {
      fullBlob: full.blob,
      fullMimeType: full.mimeType,
      fullBase64,
      thumbBlob: thumb.blob,
      thumbMimeType: thumb.mimeType,
      thumbBase64,
      width: full.width,
      height: full.height
    };
  } finally {
    decoded.cleanup();
  }
}

/* -------------------------------------------------------------------------- */
/* Guest IndexedDB Storage                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Opens (and caches) the IndexedDB connection for guest custom photos.
 * @returns {Promise<IDBDatabase>}
 */
function openPhotosDb() {
  if (cachedDbPromise) return cachedDbPromise;
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable'));
  }

  cachedDbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      let store;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        store = db.createObjectStore(IDB_STORE, { keyPath: 'key' });
      } else {
        store = event.target.transaction.objectStore(IDB_STORE);
      }
      if (!store.indexNames.contains(IDB_RECIPE_INDEX)) {
        store.createIndex(IDB_RECIPE_INDEX, 'recipeId', { unique: false });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => {
        cachedDbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      cachedDbPromise = null;
      reject(request.error || new Error('Failed to open custom photos database'));
    };
  });

  return cachedDbPromise;
}

/**
 * Revokes cached object URLs for a given guest photo key.
 * @param {string} key
 */
function revokeCachedUrlsForKey(key) {
  if (!key) return;
  for (const variant of ['full', 'thumb']) {
    const cacheKey = `${key}::${variant}`;
    const existingUrl = guestUrlCache.get(cacheKey);
    if (existingUrl) {
      try {
        URL.revokeObjectURL(existingUrl);
      } catch {
        // Ignore revoke errors
      }
      guestUrlCache.delete(cacheKey);
    }
  }
}

/**
 * Saves a guest custom photo in IndexedDB and deletes any older entries for the same recipeId.
 *
 * @param {string | number} recipeId
 * @param {{ fullBlob: Blob, thumbBlob: Blob }} blobs
 * @returns {Promise<string>} customPhotoKey
 */
export async function saveGuestCustomPhoto(recipeId, { fullBlob, thumbBlob }) {
  const normalizedRecipeId = String(recipeId);
  const customPhotoKey = `guest_photo_${normalizedRecipeId}_${Date.now()}`;
  const db = await openPhotosDb();

  const keysToRevoke = [];

  await new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);

    const insertNewRecord = () => {
      store.put({
        key: customPhotoKey,
        recipeId: normalizedRecipeId,
        fullBlob,
        thumbBlob,
        updatedAt: Date.now()
      });
    };

    if (store.indexNames.contains(IDB_RECIPE_INDEX)) {
      const index = store.index(IDB_RECIPE_INDEX);
      const cursorReq = index.openCursor(IDBKeyRange.only(normalizedRecipeId));
      cursorReq.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          if (cursor.primaryKey && cursor.primaryKey !== customPhotoKey) {
            keysToRevoke.push(String(cursor.primaryKey));
            cursor.delete();
          }
          cursor.continue();
        } else {
          insertNewRecord();
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    } else {
      const prefix = `guest_photo_${normalizedRecipeId}_`;
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = (event) => {
        const cursor = event.target.result;
        if (cursor) {
          const k = String(cursor.primaryKey || '');
          if (k.startsWith(prefix) && k !== customPhotoKey) {
            keysToRevoke.push(k);
            cursor.delete();
          }
          cursor.continue();
        } else {
          insertNewRecord();
        }
      };
      cursorReq.onerror = () => reject(cursorReq.error);
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save guest custom photo'));
    tx.onabort = () => reject(tx.error || new Error('Guest custom photo transaction aborted'));
  });

  for (const oldKey of keysToRevoke) {
    revokeCachedUrlsForKey(oldKey);
  }

  return customPhotoKey;
}

/**
 * Retrieves and caches an object URL for a stored guest custom photo.
 *
 * @param {string} key
 * @param {'full' | 'thumb'} [variant='full']
 * @returns {Promise<string | null>}
 */
export async function getGuestCustomPhotoUrl(key, variant = 'full') {
  if (!key) return null;
  const normalizedVariant = variant === 'thumb' ? 'thumb' : 'full';
  const cacheKey = `${key}::${normalizedVariant}`;

  if (guestUrlCache.has(cacheKey)) {
    return guestUrlCache.get(cacheKey);
  }

  let db;
  try {
    db = await openPhotosDb();
  } catch {
    return null;
  }

  const record = await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  if (!record) return null;
  const blob = normalizedVariant === 'thumb'
    ? (record.thumbBlob || record.fullBlob)
    : (record.fullBlob || record.thumbBlob);

  if (!blob) return null;

  const objectUrl = URL.createObjectURL(blob);
  guestUrlCache.set(cacheKey, objectUrl);
  return objectUrl;
}

/**
 * Deletes a guest custom photo from IndexedDB and revokes any cached object URLs.
 *
 * @param {string} key
 * @returns {Promise<void>}
 */
export async function deleteGuestCustomPhoto(key) {
  if (!key) return;
  revokeCachedUrlsForKey(key);

  let db;
  try {
    db = await openPhotosDb();
  } catch {
    return;
  }

  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Upload / Delete API Helpers                                                */
/* -------------------------------------------------------------------------- */

/**
 * Uploads a processed custom recipe photo to the backend API.
 *
 * @param {string | number} recipeId
 * @param {{ fullBase64: string, fullMimeType: string, thumbBase64: string, thumbMimeType: string }} processed
 * @param {string} authToken
 * @returns {Promise<object>}
 */
export async function uploadCustomRecipePhoto(recipeId, processed, authToken) {
  const endpoint = `/api/v1/recipes/${encodeURIComponent(String(recipeId))}/custom-image`;
  const headers = {
    'Content-Type': 'application/json'
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        fullBase64: processed.fullBase64,
        fullMimeType: processed.fullMimeType,
        thumbBase64: processed.thumbBase64,
        thumbMimeType: processed.thumbMimeType
      })
    });
  } catch {
    throw new Error(ERR_UPLOAD_FAILED);
  }

  if (!response || !response.ok) {
    throw new Error(ERR_UPLOAD_FAILED);
  }

  try {
    return await response.json();
  } catch {
    throw new Error(ERR_UPLOAD_FAILED);
  }
}

/**
 * Deletes a custom recipe photo from the backend API.
 *
 * @param {string | number} recipeId
 * @param {string} authToken
 * @returns {Promise<object>}
 */
export async function deleteCustomRecipePhoto(recipeId, authToken) {
  const endpoint = `/api/v1/recipes/${encodeURIComponent(String(recipeId))}/custom-image`;
  const headers = {};
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'DELETE',
      headers
    });
  } catch {
    throw new Error(ERR_DELETE_FAILED);
  }

  if (!response || !response.ok) {
    throw new Error(ERR_DELETE_FAILED);
  }

  if (response.status === 204) {
    return { ok: true };
  }

  try {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return await response.json();
    }
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

/* -------------------------------------------------------------------------- */
/* Compact Photo Picker Action Sheet UI                                       */
/* -------------------------------------------------------------------------- */

/**
 * Injects scoped Sage Green & Cream + Dark Mode + RTL + 360px mobile-safe CSS once.
 */
function ensureSheetStylesInjected() {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;

  const styleEl = document.createElement('style');
  styleEl.id = STYLE_ELEMENT_ID;
  styleEl.textContent = `
    #${BACKDROP_ELEMENT_ID} {
      position: fixed;
      inset: 0;
      z-index: 9950;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      background: rgba(15, 23, 20, 0.46);
      -webkit-backdrop-filter: blur(4px);
      backdrop-filter: blur(4px);
      opacity: 0;
      transition: opacity 180ms cubic-bezier(0.22, 1, 0.36, 1);
      padding: 0;
      box-sizing: border-box;
      direction: rtl;
      font-family: 'Heebo', -apple-system, BlinkMacSystemFont, sans-serif;
    }

    #${BACKDROP_ELEMENT_ID}.cp-open {
      opacity: 1;
    }

    #${BACKDROP_ELEMENT_ID} .cp-sheet {
      width: 100%;
      max-width: 440px;
      max-height: min(88vh, 560px);
      overflow-y: auto;
      background: var(--surface, #FAF8F4);
      color: var(--text, #1F2923);
      border-top-left-radius: 22px;
      border-top-right-radius: 22px;
      border: 1px solid var(--border, #E2DDD3);
      border-bottom: none;
      box-shadow: 0 -10px 32px rgba(15, 23, 20, 0.16);
      padding: 10px 16px calc(18px + env(safe-area-inset-bottom, 0px));
      box-sizing: border-box;
      transform: translate3d(0, 24px, 0);
      transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
      text-align: start;
    }

    #${BACKDROP_ELEMENT_ID}.cp-open .cp-sheet {
      transform: translate3d(0, 0, 0);
    }

    @media (min-width: 540px) {
      #${BACKDROP_ELEMENT_ID} {
        align-items: center;
        padding: 16px;
      }
      #${BACKDROP_ELEMENT_ID} .cp-sheet {
        border-radius: 22px;
        border-bottom: 1px solid var(--border, #E2DDD3);
        padding-bottom: 18px;
      }
    }

    @media (max-width: 375px) {
      #${BACKDROP_ELEMENT_ID} .cp-sheet {
        padding-inline: 12px;
      }
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-sheet,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-sheet,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-sheet {
      background: var(--surface, #161B18);
      color: var(--text, #F1F5F2);
      border-color: var(--border, #2C3630);
      box-shadow: 0 -12px 36px rgba(0, 0, 0, 0.5);
    }

    #${BACKDROP_ELEMENT_ID} .cp-handle {
      width: 36px;
      height: 4px;
      border-radius: 999px;
      background: var(--border, #D5CFC3);
      margin: 0 auto 12px;
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-handle,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-handle,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-handle {
      background: var(--border, #3A463F);
    }

    #${BACKDROP_ELEMENT_ID} .cp-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 14px;
    }

    #${BACKDROP_ELEMENT_ID} .cp-title-wrap {
      flex: 1 1 auto;
      min-width: 0;
    }

    #${BACKDROP_ELEMENT_ID} .cp-title {
      margin: 0;
      font-size: 1.05rem;
      font-weight: 700;
      line-height: 1.3;
      color: var(--text, #1F2923);
    }

    #${BACKDROP_ELEMENT_ID} .cp-subtitle {
      margin: 2px 0 0;
      font-size: 0.82rem;
      color: var(--text-muted, #606F66);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-title,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-title,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-title {
      color: var(--text, #F1F5F2);
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-subtitle,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-subtitle,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-subtitle {
      color: var(--text-muted, #9AA8A0);
    }

    #${BACKDROP_ELEMENT_ID} .cp-close-btn {
      flex: 0 0 auto;
      width: 34px;
      height: 34px;
      border-radius: 50%;
      border: 1px solid var(--border, #E2DDD3);
      background: var(--surface-card, #F2EFE7);
      color: var(--text, #1F2923);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 1rem;
      line-height: 1;
      cursor: pointer;
      padding: 0;
      transition: background 140ms ease, opacity 140ms ease;
    }

    #${BACKDROP_ELEMENT_ID} .cp-close-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-close-btn,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-close-btn,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-close-btn {
      background: var(--surface-card, #212924);
      border-color: var(--border, #313D36);
      color: var(--text, #F1F5F2);
    }

    #${BACKDROP_ELEMENT_ID} .cp-preview-box {
      display: none;
      margin-bottom: 12px;
      border-radius: 14px;
      overflow: hidden;
      border: 1px solid var(--border, #E2DDD3);
      background: var(--surface-card, #F2EFE7);
      position: relative;
    }

    #${BACKDROP_ELEMENT_ID} .cp-preview-box.cp-visible {
      display: block;
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-preview-box,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-preview-box,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-preview-box {
      background: var(--surface-card, #212924);
      border-color: var(--border, #313D36);
    }

    #${BACKDROP_ELEMENT_ID} .cp-preview-img {
      display: block;
      width: 100%;
      max-height: 180px;
      object-fit: cover;
    }

    #${BACKDROP_ELEMENT_ID} .cp-progress-wrap {
      display: none;
      align-items: center;
      gap: 10px;
      padding: 10px 12px;
      margin-bottom: 12px;
      border-radius: 12px;
      background: color-mix(in srgb, var(--primary, #5E7259) 10%, var(--surface-card, #F2EFE7));
      border: 1px solid color-mix(in srgb, var(--primary, #5E7259) 24%, transparent);
    }

    #${BACKDROP_ELEMENT_ID} .cp-progress-wrap.cp-visible {
      display: flex;
    }

    #${BACKDROP_ELEMENT_ID} .cp-spinner {
      flex: 0 0 auto;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 2.5px solid color-mix(in srgb, var(--primary, #5E7259) 26%, transparent);
      border-top-color: var(--primary, #5E7259);
      animation: cpSpin 0.75s linear infinite;
    }

    @keyframes cpSpin {
      to { transform: rotate(360deg); }
    }

    #${BACKDROP_ELEMENT_ID} .cp-progress-body {
      flex: 1 1 auto;
      min-width: 0;
    }

    #${BACKDROP_ELEMENT_ID} .cp-progress-label {
      font-size: 0.85rem;
      font-weight: 600;
      color: var(--text, #1F2923);
      margin-bottom: 5px;
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-progress-label,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-progress-label,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-progress-label {
      color: var(--text, #F1F5F2);
    }

    #${BACKDROP_ELEMENT_ID} .cp-progress-track {
      width: 100%;
      height: 5px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--primary, #5E7259) 18%, transparent);
      overflow: hidden;
    }

    #${BACKDROP_ELEMENT_ID} .cp-progress-fill {
      height: 100%;
      width: 35%;
      border-radius: 999px;
      background: var(--primary, #5E7259);
      transition: width 240ms ease;
    }

    #${BACKDROP_ELEMENT_ID} .cp-error {
      display: none;
      margin-bottom: 12px;
      padding: 10px 12px;
      border-radius: 12px;
      background: rgba(185, 28, 28, 0.09);
      border: 1px solid rgba(185, 28, 28, 0.28);
      color: #991B1B;
      font-size: 0.84rem;
      font-weight: 600;
      line-height: 1.4;
      overflow-wrap: anywhere;
    }

    #${BACKDROP_ELEMENT_ID} .cp-error.cp-visible {
      display: block;
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-error,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-error,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-error {
      background: rgba(239, 68, 68, 0.14);
      border-color: rgba(248, 113, 113, 0.32);
      color: #FCA5A5;
    }

    #${BACKDROP_ELEMENT_ID} .cp-actions {
      display: flex;
      flex-direction: column;
      gap: 9px;
    }

    #${BACKDROP_ELEMENT_ID} .cp-btn {
      width: 100%;
      min-height: 48px;
      border-radius: 14px;
      padding: 11px 14px;
      font-family: inherit;
      font-size: 0.94rem;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      cursor: pointer;
      border: 1px solid transparent;
      box-sizing: border-box;
      transition: transform 120ms ease, opacity 140ms ease, background 140ms ease;
    }

    #${BACKDROP_ELEMENT_ID} .cp-btn:active:not(:disabled) {
      transform: scale(0.985);
    }

    #${BACKDROP_ELEMENT_ID} .cp-btn:disabled {
      opacity: 0.52;
      cursor: not-allowed;
    }

    #${BACKDROP_ELEMENT_ID} .cp-btn--primary {
      background: var(--primary, #5E7259);
      color: #FFFFFF;
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-btn--primary,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-btn--primary,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-btn--primary {
      background: var(--primary, #6F866A);
      color: #FFFFFF;
    }

    #${BACKDROP_ELEMENT_ID} .cp-btn--secondary {
      background: var(--surface-card, #F2EFE7);
      color: var(--text, #1F2923);
      border-color: var(--border, #DDD7CA);
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-btn--secondary,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-btn--secondary,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-btn--secondary {
      background: var(--surface-card, #212924);
      color: var(--text, #F1F5F2);
      border-color: var(--border, #313D36);
    }

    #${BACKDROP_ELEMENT_ID} .cp-btn--danger {
      background: rgba(185, 28, 28, 0.08);
      color: #B91C1C;
      border-color: rgba(185, 28, 28, 0.22);
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-btn--danger,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-btn--danger,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-btn--danger {
      background: rgba(239, 68, 68, 0.14);
      color: #FCA5A5;
      border-color: rgba(248, 113, 113, 0.28);
    }

    #${BACKDROP_ELEMENT_ID} .cp-guest-note {
      margin: 12px 2px 0;
      font-size: 0.78rem;
      line-height: 1.45;
      color: var(--text-muted, #606F66);
      text-align: center;
      overflow-wrap: anywhere;
    }

    body.dark-theme #${BACKDROP_ELEMENT_ID} .cp-guest-note,
    html.dark-theme #${BACKDROP_ELEMENT_ID} .cp-guest-note,
    [data-theme="dark"] #${BACKDROP_ELEMENT_ID} .cp-guest-note {
      color: var(--text-muted, #9AA8A0);
    }

    #${BACKDROP_ELEMENT_ID} .cp-file-input {
      display: none;
    }

    @media (prefers-reduced-motion: reduce) {
      #${BACKDROP_ELEMENT_ID},
      #${BACKDROP_ELEMENT_ID} .cp-sheet,
      #${BACKDROP_ELEMENT_ID} .cp-btn,
      #${BACKDROP_ELEMENT_ID} .cp-progress-fill {
        transition: none;
      }
      #${BACKDROP_ELEMENT_ID} .cp-spinner {
        animation: none;
      }
    }
  `;

  document.head.appendChild(styleEl);
}

/**
 * Closes any currently open custom photo sheet.
 */
export function closeCustomPhotoSheet() {
  if (activeSheetController && typeof activeSheetController.close === 'function') {
    activeSheetController.close(true);
  }
}

/**
 * Extracts custom image URLs from API response payload shapes.
 * @param {any} payload
 * @returns {{ customImageUrl: string | null, customThumbUrl: string | null }}
 */
function extractUploadedUrls(payload) {
  const source = (payload && typeof payload === 'object')
    ? (payload.recipe || payload.data || payload)
    : {};
  return {
    customImageUrl: typeof source.customImageUrl === 'string' ? source.customImageUrl : null,
    customThumbUrl: typeof source.customThumbUrl === 'string' ? source.customThumbUrl : null
  };
}

/**
 * Opens a compact bottom-sheet photo picker for selecting, capturing, or removing a recipe photo.
 *
 * @param {{
 *   recipe: { id?: string | number, _id?: string | number, title?: string, customPhotoKey?: string | null },
 *   isSignedIn?: boolean,
 *   authToken?: string,
 *   hasCustomPhoto?: boolean,
 *   onPreview?: (url: string | null) => void,
 *   onUploading?: (isUploading: boolean) => void,
 *   onSuccess?: (result: { customImageUrl: string | null, customThumbUrl: string | null, customPhotoKey: string | null }) => void,
 *   onRemove?: () => void,
 *   onError?: (msg: string) => void
 * }} opts
 * @returns {{ close: () => void }}
 */
export function openCustomPhotoSheet(opts = {}) {
  if (typeof document === 'undefined' || !document.body) {
    return { close: () => {} };
  }

  closeCustomPhotoSheet();
  ensureSheetStylesInjected();

  const {
    recipe = {},
    isSignedIn = false,
    authToken = '',
    hasCustomPhoto = false,
    onPreview,
    onUploading,
    onSuccess,
    onRemove,
    onError
  } = opts;

  const recipeId = recipe && (recipe.id != null ? recipe.id : recipe._id);
  let isBusy = false;
  let isClosed = false;
  let tempPreviewUrl = null;

  const backdrop = document.createElement('div');
  backdrop.id = BACKDROP_ELEMENT_ID;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'בחירת תמונה למתכון');

  const sheet = document.createElement('div');
  sheet.className = 'cp-sheet';

  const handle = document.createElement('div');
  handle.className = 'cp-handle';
  handle.setAttribute('aria-hidden', 'true');

  const header = document.createElement('div');
  header.className = 'cp-header';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'cp-title-wrap';

  const titleEl = document.createElement('h3');
  titleEl.className = 'cp-title';
  titleEl.textContent = 'תמונה למתכון';
  titleWrap.appendChild(titleEl);

  if (recipe && typeof recipe.title === 'string' && recipe.title.trim()) {
    const subtitleEl = document.createElement('p');
    subtitleEl.className = 'cp-subtitle';
    subtitleEl.textContent = recipe.title.trim();
    titleWrap.appendChild(subtitleEl);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'cp-close-btn';
  closeBtn.setAttribute('aria-label', 'סגור');
  closeBtn.textContent = '✕';

  header.appendChild(titleWrap);
  header.appendChild(closeBtn);

  const previewBox = document.createElement('div');
  previewBox.className = 'cp-preview-box';
  const previewImg = document.createElement('img');
  previewImg.className = 'cp-preview-img';
  previewImg.alt = 'תצוגה מקדימה של התמונה שנבחרה';
  previewBox.appendChild(previewImg);

  const progressWrap = document.createElement('div');
  progressWrap.className = 'cp-progress-wrap';
  progressWrap.setAttribute('aria-live', 'polite');

  const spinner = document.createElement('div');
  spinner.className = 'cp-spinner';
  spinner.setAttribute('aria-hidden', 'true');

  const progressBody = document.createElement('div');
  progressBody.className = 'cp-progress-body';

  const progressLabel = document.createElement('div');
  progressLabel.className = 'cp-progress-label';
  progressLabel.textContent = 'מעבד תמונה...';

  const progressTrack = document.createElement('div');
  progressTrack.className = 'cp-progress-track';
  const progressFill = document.createElement('div');
  progressFill.className = 'cp-progress-fill';
  progressTrack.appendChild(progressFill);

  progressBody.appendChild(progressLabel);
  progressBody.appendChild(progressTrack);
  progressWrap.appendChild(spinner);
  progressWrap.appendChild(progressBody);

  const errorBox = document.createElement('div');
  errorBox.className = 'cp-error';
  errorBox.setAttribute('role', 'alert');

  const actions = document.createElement('div');
  actions.className = 'cp-actions';

  const galleryBtn = document.createElement('button');
  galleryBtn.type = 'button';
  galleryBtn.className = 'cp-btn cp-btn--primary';
  galleryBtn.textContent = '🖼️ בחר תמונה מהגלריה';

  const cameraBtn = document.createElement('button');
  cameraBtn.type = 'button';
  cameraBtn.className = 'cp-btn cp-btn--secondary';
  cameraBtn.textContent = '📷 צלם תמונה';

  const galleryInput = document.createElement('input');
  galleryInput.type = 'file';
  galleryInput.className = 'cp-file-input';
  galleryInput.accept = 'image/jpeg,image/png,image/webp,image/*';

  const cameraInput = document.createElement('input');
  cameraInput.type = 'file';
  cameraInput.className = 'cp-file-input';
  cameraInput.accept = 'image/*';
  cameraInput.setAttribute('capture', 'environment');

  actions.appendChild(galleryBtn);
  actions.appendChild(cameraBtn);

  let removeBtn = null;
  if (hasCustomPhoto) {
    removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'cp-btn cp-btn--danger';
    removeBtn.textContent = '🗑️ הסר תמונה מותאמת';
    actions.appendChild(removeBtn);
  }

  sheet.appendChild(handle);
  sheet.appendChild(header);
  sheet.appendChild(previewBox);
  sheet.appendChild(progressWrap);
  sheet.appendChild(errorBox);
  sheet.appendChild(actions);
  sheet.appendChild(galleryInput);
  sheet.appendChild(cameraInput);

  if (!isSignedIn) {
    const guestNote = document.createElement('p');
    guestNote.className = 'cp-guest-note';
    guestNote.textContent = 'התמונה נשמרת מקומית במכשיר · התחברו עם Google לשמירה בענן';
    sheet.appendChild(guestNote);
  }

  backdrop.appendChild(sheet);
  document.body.appendChild(backdrop);

  const revokeTempPreview = () => {
    if (tempPreviewUrl) {
      const urlToRevoke = tempPreviewUrl;
      tempPreviewUrl = null;
      setTimeout(() => {
        try {
          URL.revokeObjectURL(urlToRevoke);
        } catch {
          // Ignore revoke errors
        }
      }, 1500);
    }
  };

  const setBusy = (busy, labelText = '', pct = 35) => {
    isBusy = busy;
    galleryBtn.disabled = busy;
    cameraBtn.disabled = busy;
    closeBtn.disabled = busy;
    if (removeBtn) removeBtn.disabled = busy;

    if (busy) {
      progressLabel.textContent = labelText || 'מעבד תמונה...';
      progressFill.style.width = `${pct}%`;
      progressWrap.classList.add('cp-visible');
    } else {
      progressWrap.classList.remove('cp-visible');
    }

    if (typeof onUploading === 'function') {
      try {
        onUploading(busy);
      } catch {
        // Ignore callback errors
      }
    }
  };

  const showError = (msg) => {
    errorBox.textContent = msg;
    errorBox.classList.add('cp-visible');
  };

  const clearError = () => {
    errorBox.textContent = '';
    errorBox.classList.remove('cp-visible');
  };

  const clearPreview = () => {
    previewImg.removeAttribute('src');
    previewBox.classList.remove('cp-visible');
    revokeTempPreview();
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Escape' && !isBusy) {
      close(false);
    }
  };

  const close = (force = false) => {
    if (isClosed) return;
    if (isBusy && !force) return;
    isClosed = true;
    if (typeof window !== 'undefined') window.__appNavStack?.remove('custom-photo-sheet');
    document.removeEventListener('keydown', handleKeyDown);
    if (activeSheetController && activeSheetController.backdrop === backdrop) {
      activeSheetController = null;
    }
    backdrop.classList.remove('cp-open');
    revokeTempPreview();
    setTimeout(() => {
      if (backdrop.parentNode) {
        backdrop.parentNode.removeChild(backdrop);
      }
    }, 190);
  };

  const handleSelectedFile = async (file) => {
    if (!file || isBusy) return;
    clearError();
    setBusy(true, 'מעבד תמונה...', 30);

    try {
      const processed = await processRecipePhotoFile(file);
      if (isClosed) return;

      revokeTempPreview();
      tempPreviewUrl = URL.createObjectURL(processed.fullBlob);
      previewImg.src = tempPreviewUrl;
      previewBox.classList.add('cp-visible');

      if (typeof onPreview === 'function') {
        try {
          onPreview(tempPreviewUrl);
        } catch {
          // Ignore callback errors
        }
      }

      if (isSignedIn) {
        setBusy(true, 'מעלה תמונה...', 72);
        const uploaded = await uploadCustomRecipePhoto(recipeId, processed, authToken);
        if (isClosed) return;

        setBusy(true, 'הושלם!', 100);
        const { customImageUrl, customThumbUrl } = extractUploadedUrls(uploaded);

        if (typeof onSuccess === 'function') {
          onSuccess({
            customImageUrl,
            customThumbUrl,
            customPhotoKey: null
          });
        }
        setBusy(false);
        close(true);
      } else {
        setBusy(true, 'שומר תמונה במכשיר...', 75);
        const customPhotoKey = await saveGuestCustomPhoto(recipeId, {
          fullBlob: processed.fullBlob,
          thumbBlob: processed.thumbBlob
        });
        if (isClosed) return;

        const [customImageUrl, customThumbUrl] = await Promise.all([
          getGuestCustomPhotoUrl(customPhotoKey, 'full'),
          getGuestCustomPhotoUrl(customPhotoKey, 'thumb')
        ]);

        setBusy(true, 'הושלם!', 100);
        if (typeof onSuccess === 'function') {
          onSuccess({
            customImageUrl,
            customThumbUrl,
            customPhotoKey
          });
        }
        setBusy(false);
        close(true);
      }
    } catch (err) {
      const message = err && err.message === ERR_INVALID_FILE
        ? ERR_INVALID_FILE
        : ERR_UPLOAD_FAILED;

      clearPreview();
      if (typeof onPreview === 'function') {
        try {
          onPreview(null);
        } catch {
          // Ignore callback errors
        }
      }

      setBusy(false);
      showError(message);

      if (typeof onError === 'function') {
        try {
          onError(message);
        } catch {
          // Ignore callback errors
        }
      }
    }
  };

  const handleRemoveClick = async () => {
    if (isBusy) return;
    clearError();
    setBusy(true, 'מסיר תמונה מותאמת...', 60);

    try {
      if (isSignedIn && recipeId != null) {
        await deleteCustomRecipePhoto(recipeId, authToken);
      }
      if (recipe && recipe.customPhotoKey) {
        await deleteGuestCustomPhoto(recipe.customPhotoKey);
      }
      if (isClosed) return;

      if (typeof onRemove === 'function') {
        onRemove();
      }
      setBusy(false);
      close(true);
    } catch {
      setBusy(false);
      showError(ERR_DELETE_FAILED);
      if (typeof onError === 'function') {
        try {
          onError(ERR_DELETE_FAILED);
        } catch {
          // Ignore callback errors
        }
      }
    }
  };

  galleryBtn.addEventListener('click', () => {
    if (isBusy) return;
    galleryInput.value = '';
    galleryInput.click();
  });

  cameraBtn.addEventListener('click', () => {
    if (isBusy) return;
    cameraInput.value = '';
    cameraInput.click();
  });

  galleryInput.addEventListener('change', (event) => {
    const file = event.target && event.target.files ? event.target.files[0] : null;
    handleSelectedFile(file);
  });

  cameraInput.addEventListener('change', (event) => {
    const file = event.target && event.target.files ? event.target.files[0] : null;
    handleSelectedFile(file);
  });

  if (removeBtn) {
    removeBtn.addEventListener('click', handleRemoveClick);
  }

  closeBtn.addEventListener('click', () => close(false));

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop && !isBusy) {
      close(false);
    }
  });

  document.addEventListener('keydown', handleKeyDown);

  activeSheetController = { backdrop, close };
  if (typeof window !== 'undefined') {
    window.__appNavStack?.push('custom-photo-sheet', () => close(false), { canClose: () => !isBusy });
  }

  requestAnimationFrame(() => {
    if (!isClosed) {
      backdrop.classList.add('cp-open');
    }
  });

  return { close: () => close(false) };
}
