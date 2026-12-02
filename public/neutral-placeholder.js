/**
 * Neutral Recipe Image Placeholder & Migration Module (MyRecipesApp v2.5.0).
 *
 * Zero-dependency ESM module shared across client surfaces so every imageless
 * recipe renders ONE single, consistent neutral placeholder SVG without stock
 * food photography or dish-specific themed emojis.
 */

// Warm parchment neutral gradient (#F5EFE6 -> #EFE5D8) with a clean, dish-agnostic
// vector chef-hat & cloche icon (no cake, salad, meat, or emoji).
const RAW_NEUTRAL_PLACEHOLDER_SVG =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 300' width='100%' height='100%' role='img' aria-label='Recipe placeholder'>" +
  "<defs>" +
  "<linearGradient id='npBg' x1='0%' y1='0%' x2='100%' y2='100%'>" +
  "<stop offset='0%' stop-color='#F5EFE6'/>" +
  "<stop offset='100%' stop-color='#EFE5D8'/>" +
  "</linearGradient>" +
  "</defs>" +
  "<rect width='400' height='300' fill='url(#npBg)'/>" +
  "<circle cx='200' cy='144' r='58' fill='#FCFAF6' fill-opacity='0.85' stroke='#D8C4AE' stroke-width='2'/>" +
  "<g fill='none' stroke='#6B4636' stroke-width='4' stroke-linecap='round' stroke-linejoin='round'>" +
  "<path d='M174 148c-10 0-16-7-16-15 0-8 6-14 14-15 3-11 14-18 28-18s25 7 28 18c8 1 14 7 14 15 0 8-6 15-16 15'/>" +
  "<path d='M174 148v22a4 4 0 0 0 4 4h44a4 4 0 0 0 4-4v-22'/>" +
  "<line x1='174' y1='162' x2='226' y2='162'/>" +
  "<line x1='190' y1='134' x2='190' y2='148'/>" +
  "<line x1='200' y1='130' x2='200' y2='148'/>" +
  "<line x1='210' y1='134' x2='210' y2='148'/>" +
  "</g>" +
  "</svg>";

/**
 * Single consistent neutral placeholder SVG data URI used for every imageless recipe.
 */
export const NEUTRAL_RECIPE_PLACEHOLDER_SVG =
  `data:image/svg+xml;utf8,${encodeURIComponent(RAW_NEUTRAL_PLACEHOLDER_SVG)}`;

const STOCK_IMAGE_HOST_PATTERNS = [
  /(^|\.)images\.unsplash\.com$/i,
  /(^|\.)unsplash\.com$/i,
  /(^|\.)images\.pexels\.com$/i,
  /(^|\.)pexels\.com$/i,
  /(^|\.)cdn\.pixabay\.com$/i,
  /(^|\.)pixabay\.com$/i,
];

const LEGACY_THEMED_FOOD_EMOJIS = [
  '🍰',
  '🥗',
  '🍝',
  '🍕',
  '🍔',
  '🍖',
  '🐟',
  '🥖',
  '🍳',
  '🍲',
  '🍽️',
  '🍽',
];

const LEGACY_PLACEHOLDER_LABELS = [
  'מתכון ללא תמונה',
  'מתכון SousChef AI',
];

function safeDecodeUriComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Returns true if the URL is empty/missing, points to a stock photography host
 * (Unsplash/Pexels/Pixabay), or is a legacy themed/emoji placeholder SVG data URI.
 * Returns false for real extracted/uploaded images (Instagram, TikTok, YouTube,
 * user-uploaded raster data URIs, image-proxy URLs, or non-stock URLs) as well as
 * the canonical NEUTRAL_RECIPE_PLACEHOLDER_SVG itself.
 *
 * @param {unknown} url
 * @returns {boolean}
 */
export function isStockOrThemedPlaceholderUrl(url) {
  if (typeof url !== 'string') return true;
  const trimmed = url.trim();
  if (!trimmed) return true;

  // Our canonical neutral placeholder is already migrated and clean
  if (trimmed === NEUTRAL_RECIPE_PLACEHOLDER_SVG) return false;

  // Real user-uploaded raster images are never stock/themed placeholders
  if (/^data:image\/(?:jpeg|jpg|png|webp|gif|avif);/i.test(trimmed)) {
    return false;
  }

  // Check SVG data URIs for legacy themed food emojis or legacy Hebrew labels
  if (/^data:image\/svg\+xml/i.test(trimmed)) {
    const decoded = safeDecodeUriComponent(trimmed);
    for (const emoji of LEGACY_THEMED_FOOD_EMOJIS) {
      if (trimmed.includes(emoji) || decoded.includes(emoji)) {
        return true;
      }
    }
    for (const label of LEGACY_PLACEHOLDER_LABELS) {
      if (trimmed.includes(label) || decoded.includes(label)) {
        return true;
      }
    }
    return false;
  }

  // Server-side social image proxy URLs represent real extracted thumbnails
  if (trimmed.startsWith('/api/v1/recipes/image-proxy')) {
    return false;
  }

  // Inspect HTTP(S) hostnames for stock photography providers
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const hostname = parsed.hostname.toLowerCase();
      if (STOCK_IMAGE_HOST_PATTERNS.some((re) => re.test(hostname))) {
        return true;
      }
      return false;
    } catch {
      return true;
    }
  }

  // Fallback substring check for protocol-relative or malformed stock URLs
  if (/(?:images\.)?unsplash\.com|(?:images\.)?pexels\.com|(?:cdn\.)?pixabay\.com/i.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Migrates an array of saved recipes in-place so any non-curated recipe whose
 * imageUrl is a stock photo (Unsplash/Pexels/Pixabay) or legacy themed SVG
 * illustration has its imageUrl cleared to ''.
 *
 * Recipes with real extracted/uploaded images and curated built-in recipes are
 * left completely untouched.
 *
 * @param {Array<Record<string, any>>} recipes
 * @returns {{ migratedCount: number, migratedIds: string[] }}
 */
export function migrateRecipeImagesToNeutralPlaceholder(recipes) {
  if (!Array.isArray(recipes)) {
    return { migratedCount: 0, migratedIds: [] };
  }

  let migratedCount = 0;
  const migratedIds = [];

  for (const recipe of recipes) {
    if (!recipe || typeof recipe !== 'object') continue;

    // Preserve curated built-in recipes
    const idStr = typeof recipe.id === 'string' ? recipe.id : '';
    if (recipe.isCurated === true || recipe.curated === true || idStr.startsWith('curated_')) {
      continue;
    }

    const currentUrl = typeof recipe.imageUrl === 'string' ? recipe.imageUrl.trim() : '';
    if (!currentUrl) {
      // Already empty: renders NEUTRAL_RECIPE_PLACEHOLDER_SVG consistently
      continue;
    }

    if (isStockOrThemedPlaceholderUrl(currentUrl)) {
      recipe.imageUrl = '';
      migratedCount += 1;
      if (idStr) {
        migratedIds.push(idStr);
      }
    }
  }

  return { migratedCount, migratedIds };
}
