#!/usr/bin/env node
/**
 * One-off bulk social-media recipe importer for MyRecipesApp.
 *
 * Pure Node.js ESM (Node 22+ built-in fetch, zero external npm dependencies).
 * Reads auth token strictly from process.env.MYRECIPES_AUTH_TOKEN and never
 * prints or persists secrets to stdout, stderr, state JSON, or report files.
 *
 * Usage:
 *   MYRECIPES_AUTH_TOKEN="<token>" node scripts/bulk-import-links.mjs [options]
 *
 * Options:
 *   --dry-run                Run auth/quota check, normalization, pre-classification,
 *                            and dedupe against existing book without calling /extract.
 *   --api-base <url>         Override API base URL (default: env MYRECIPES_API_BASE
 *                            or https://my-recipes-app-mu.vercel.app).
 *   --out-dir <path>         Directory for import-state.json, import-report.md,
 *                            and import-report.csv (default: current repo root ".").
 *   --only <indices>         Optional comma-separated 1-based indices (e.g. 1,2,15).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const DEFAULT_API_BASE = 'https://my-recipes-app-mu.vercel.app';
const START_DELAY_MS = 3500;
const DISH_DELAY_MS = 1000;
const EXTRACT_TIMEOUT_MS = 110_000;
const STANDARD_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [5000, 12_000, 25_000];
const JOB_POLL_ATTEMPTS = 4;
const JOB_POLL_INTERVAL_MS = 4000;

/**
 * Embedded ordered list of 34 links (1-based index preserved in reports).
 */
const RAW_LINKS = [
  'https://www.instagram.com/reel/Da7gBW4RWRs/',
  'https://www.instagram.com/reel/DbDKgIox7aL/',
  'https://www.tiktok.com/@avivaink/video/7479793663615241493?lang=he-IL',
  'https://www.facebook.com/share/r/1CCCuV5RfG/?mibextid=wwXIfr',
  'https://www.instagram.com/reel/DdOH685o1j6/',
  'https://www.instagram.com/reel/Ddg2bWGNDKY/',
  'https://www.instagram.com/reel/DdmrJ9USIOj/',
  'https://www.instagram.com/reel/DeZjlX2t7Mf/',
  'https://www.instagram.com/reel/DdhRQOTN4d4/',
  'https://www.instagram.com/reel/DdyBiyRhsCA/',
  'https://www.instagram.com/reel/DdqMcUwOvTt/',
  'https://www.instagram.com/p/DdeOsRsEQZC/',
  'https://www.instagram.com/reel/DeBhCsyxdaG/',
  'https://www.instagram.com/reel/DeEcM7rA3Ov/',
  'https://peterthomasroth.co.il/product/firmx_eye_easy/?ref=4923',
  'https://www.instagram.com/reel/DcWb1WLq-7y/',
  'https://www.instagram.com/reel/DdUMnixoD61/',
  'https://www.instagram.com/p/DfQBLeygewi/',
  'https://www.instagram.com/reel/Dfc4H01NK0T/',
  'https://www.instagram.com/reel/DfpxliCuH9D/',
  'https://www.instagram.com/reel/Df4uWVHhZYg/',
  'https://www.instagram.com/reel/DgNtc-Iodcu/',
  'https://www.instagram.com/reel/Dd9S5lwIzIZ/',
  'https://www.instagram.com/reel/DdzCNq_owbj/',
  'https://www.instagram.com/reel/DebCf5II4KM/',
  'https://www.instagram.com/reel/DfcxVsDOfX7/',
  'https://www.instagram.com/reel/DgQD0W0RDsV/',
  'https://www.instagram.com/reel/DdR2cZFthtx/',
  'https://www.instagram.com/reel/Ddi6dbOhYPE/',
  'https://www.instagram.com/reel/DeJycVbjAf9/',
  'https://www.instagram.com/p/DffPfG0ADAR/',
  'https://www.instagram.com/reel/DfxfGW7xroo/',
  'https://www.instagram.com/reel/DgIHqAdt2b2/',
  'https://www.instagram.com/reel/DeNCUZhuddj/',
];

const TRACKING_EXACT_PARAMS = new Set([
  'igsh',
  'igshid',
  'mibextid',
  'dlrf',
  'fbclid',
  'lang',
  'is_from_webapp',
  'sender_device',
  'rdid',
  'share_url',
]);

// Non-recipe content heuristics (Hebrew + English)
const NON_RECIPE_PATTERNS = [
  {
    category: 'fitness/workout',
    regex: /\b(workout|fitness|stretching|pilates|cardio|abs workout|gym routine|yoga flow)\b|אימון|מתיחות|כושר|פילאטיס|שרירי בטן|תרגילי\s+כושר/i,
  },
  {
    category: 'skincare/beauty',
    regex: /\b(skincare|skin care|face cream|eye cream|serum|wrinkles|retinol|moisturizer|cleanser|sunscreen|spf)\b|טיפוח\s+העור|קרם\s+עיניים|קרם\s+פנים|סרום|קמטים|עור\s+הפנים|מסיכת\s+פנים/i,
  },
  {
    category: 'gardening/plants',
    regex: /\b(gardening|houseplant|potting soil|repotting|fertilizer|succulent|monstera)\b|צמחים|גינה|גינון|עציץ|עציצים|שתילה|השקיה/i,
  },
  {
    category: 'motivation/mindset',
    regex: /\b(motivation|mindset|self[- ]improvement|affirmations|life lesson)\b|השראה|מוטיבציה|התפתחות\s+אישית|העצמה\s+אישית/i,
  },
  {
    category: 'product promo',
    regex: /\b(discount code|promo code|use code|shop now|buy now|affiliate link|limited offer)\b|קוד\s+קופון|קוד\s+הנחה|קישור\s+לרכישה|מבצע\s+מטורף|הנחה\s+בלעדית/i,
  },
];

// Food-related signals to avoid false positives when a recipe mentions "cream" (קרם) etc.
const CULINARY_SIGNAL_REGEX =
  /\b(bake|boil|simmer|fry|roast|whisk|dough|flour|sugar|salt|pepper|garlic|onion|olive oil|butter|oven|pan|sauce|salad|soup|cake|pasta|chicken|beef|salmon|egg|cheese)\b|אפייה|לאפות|לבשל|לטגן|לערבב|בצק|קמח|סוכר|מלח|פלפל|שום|בצל|שמן\s+זית|חמאה|תנור|מחבת|רוטב|סלט|מרק|עוגה|פסטה|עוף|בשר|סלמון|ביצים|גבינה|כפות|כפית|כוסות|גרם|מ"ל|תבנית/i;

const HEBREW_CHAR_REGEX = /[\u0590-\u05FF]/;
const QUANTITY_REGEX = /(\d+([.,/]\d+)?|\u00BC|\u00BD|\u00BE|\b(half|quarter|pinch|dash)\b|כף|כפות|כפית|כפיות|כוס|כוסות|גרם|ק"ג|קילו|מ"ל|ליטר|חבילה|יחידה|יחידות|שן|שיני|קורט|חצי|רבע|שליש|מעט)/i;

function parseArgs(argv) {
  const args = {
    dryRun: false,
    apiBase: (process.env.MYRECIPES_API_BASE || DEFAULT_API_BASE).trim().replace(/\/+$/, ''),
    outDir: '.',
    only: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--api-base' && i + 1 < argv.length) {
      args.apiBase = argv[++i].trim().replace(/\/+$/, '');
    } else if (token.startsWith('--api-base=')) {
      args.apiBase = token.slice('--api-base='.length).trim().replace(/\/+$/, '');
    } else if (token === '--out-dir' && i + 1 < argv.length) {
      args.outDir = argv[++i].trim();
    } else if (token.startsWith('--out-dir=')) {
      args.outDir = token.slice('--out-dir='.length).trim();
    } else if (token === '--only' && i + 1 < argv.length) {
      args.only = parseIndexSet(argv[++i]);
    } else if (token.startsWith('--only=')) {
      args.only = parseIndexSet(token.slice('--only='.length));
    } else if (token === '--help' || token === '-h') {
      printUsage();
      process.exit(0);
    } else {
      throw new Error(`Unknown CLI argument: ${token}`);
    }
  }

  return args;
}

function parseIndexSet(raw) {
  const set = new Set();
  for (const part of String(raw).split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const num = Number.parseInt(trimmed, 10);
    if (!Number.isInteger(num) || num < 1 || num > RAW_LINKS.length) {
      throw new Error(`Invalid --only index "${trimmed}". Expected integers between 1 and ${RAW_LINKS.length}.`);
    }
    set.add(num);
  }
  if (set.size === 0) {
    throw new Error('--only requires at least one valid index.');
  }
  return set;
}

function printUsage() {
  console.log([
    'Usage: MYRECIPES_AUTH_TOKEN="<token>" node scripts/bulk-import-links.mjs [options]',
    '',
    'Options:',
    '  --dry-run            Validate auth/quota, normalize, pre-classify, and dedupe without calling /extract',
    '  --api-base <url>     API base URL (default: MYRECIPES_API_BASE or https://my-recipes-app-mu.vercel.app)',
    '  --out-dir <path>     Output directory for import-state.json, import-report.md, import-report.csv (default: .)',
    '  --only <1,2,3>       Process only specified 1-based link indices',
  ].join('\n'));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function maskEmail(email) {
  if (!email || typeof email !== 'string') return '(none)';
  const at = email.indexOf('@');
  if (at <= 1) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function sanitizeText(text, secretToken) {
  let out = String(text ?? '');
  if (secretToken && secretToken.length >= 6) {
    out = out.split(secretToken).join('[REDACTED_TOKEN]');
  }
  // Redact any accidental Bearer JWT strings
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  return out;
}

function normalizeSourceUrlForTombstone(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const exactTrackingParams = new Set([
      'igsh', 'igshid', 'fbclid', 'si', 's', 'ref', 'source',
      'mibextid', 'dlrf', 'rdid', 'share_app_id', 'is_from_webapp',
      'sender_device', 'xtok', 'rpxt', 'exln', 'srtk', 'share_id',
    ]);
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (lower.startsWith('utm_') || exactTrackingParams.has(lower)) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    const pathname = parsed.pathname.toLowerCase().replace(/\/+$/, '');
    const search = parsed.searchParams.toString().toLowerCase();
    const protocol = parsed.protocol.toLowerCase() || 'https:';
    return `${protocol}//${host}${pathname}${search ? `?${search}` : ''}`;
  } catch {
    return trimmed
      .toLowerCase()
      .replace(/^https?:\/\/(www\.)?/, 'https://')
      .split('?')[0]
      .replace(/\/+$/, '');
  }
}

function hashSourceUrl(url) {
  const normalized = normalizeSourceUrlForTombstone(url);
  if (!normalized) return null;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

/**
 * Normalize URL by stripping known tracking query params while preserving
 * TikTok video path and keeping ?ref= on peterthomasroth.co.il untouched.
 */
function normalizeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    const isPeterThomasRoth = host === 'peterthomasroth.co.il' || host.endsWith('.peterthomasroth.co.il');

    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (isPeterThomasRoth && lower === 'ref') {
        continue;
      }
      if (lower.startsWith('utm_') || TRACKING_EXACT_PARAMS.has(lower)) {
        parsed.searchParams.delete(key);
      }
    }

    let pathname = parsed.pathname;
    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }
    parsed.pathname = pathname;

    const search = parsed.searchParams.toString();
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname}${search ? `?${search}` : ''}`;
  } catch {
    return String(rawUrl || '').trim();
  }
}

/**
 * Deterministic source URL normalization matching SyncService.normalizeRecipeSourceUrl.
 */
function normalizeRecipeSourceUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const exactTrackingParams = new Set(['igsh', 'igshid', 'fbclid', 's', 'ref']);
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (lower.startsWith('utm_') || exactTrackingParams.has(lower)) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    const pathname = parsed.pathname.replace(/\/+$/, '');
    const search = parsed.searchParams.toString();
    const protocol = parsed.protocol.toLowerCase() || 'https:';
    return `${protocol}//${host}${pathname}${search ? `?${search}` : ''}`;
  } catch {
    return trimmed
      .toLowerCase()
      .replace(/^https?:\/\/(www\.)?/, 'https://')
      .split('?')[0]
      .replace(/\/+$/, '');
  }
}

function hashRecipeSourceUrl(url) {
  const normalized = normalizeRecipeSourceUrl(url);
  if (!normalized) return null;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

/**
 * Canonical deduplication key matching SyncService.canonicalUrlKey.
 */
function canonicalUrlKey(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const clean = rawUrl.trim();
  if (!clean) return '';

  try {
    const parsed = new URL(clean.startsWith('http') ? clean : `https://${clean}`);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

    // YouTube
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
      const v = parsed.searchParams.get('v');
      if (v) return `youtube:video:${v}`;
      const pathMatch = parsed.pathname.match(/^\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]+)/i);
      if (pathMatch) return `youtube:video:${pathMatch[1]}`;
    } else if (host === 'youtu.be') {
      const v = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      if (v) return `youtube:video:${v}`;
    }

    // Instagram (Reels, Posts, IGTV, /username/reel/ID) - preserves shortcode case
    if (host === 'instagram.com' || host === 'm.instagram.com') {
      const igMatch = parsed.pathname.match(/^(?:\/[a-zA-Z0-9._-]+)?\/(?:reel|reels|p|tv)\/([a-zA-Z0-9_-]+)/i);
      if (igMatch) return `instagram:post:${igMatch[1]}`;
    }

    // TikTok (Video, Photo carousel, Shortlinks)
    if (host === 'tiktok.com' || host === 'm.tiktok.com') {
      const ttMatch = parsed.pathname.match(/(?:video|photo|v)\/(\d+)/i);
      if (ttMatch) return `tiktok:video:${ttMatch[1]}`;
    } else if (host === 'vt.tiktok.com' || host === 'vm.tiktok.com') {
      const code = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      if (code) return `tiktok:short:${code}`;
    }

    const normalizedPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${normalizedPath}`;
  } catch {
    return clean
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('?')[0]
      .replace(/\/+$/, '');
  }
}

/**
 * Build a deterministic, alphanumeric-safe jobId for idempotent server tracking.
 */
function buildJobId(index, key) {
  const shortPart = String(key || 'link')
    .replace(/^instagram:post:/, '')
    .replace(/^tiktok:video:/, 'tt')
    .replace(/^youtube:video:/, 'yt')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(-16) || 'item';
  return `bulk_v242_${index}_${shortPart}`;
}

/**
 * Pre-classify non-recipe URLs before touching extraction quota.
 */
function preClassifyUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'peterthomasroth.co.il' && parsed.pathname.toLowerCase().includes('/product/')) {
      return {
        skip: true,
        result: 'needs review',
        reason: 'not a recipe/video (shop product page)',
      };
    }
  } catch {
    // Fall through to extraction
  }
  return { skip: false };
}

/**
 * Analyze extracted recipe quality and classify as "imported" vs "needs review".
 */
function classifyExtractedRecipes(recipes) {
  if (!Array.isArray(recipes) || recipes.length === 0) {
    return {
      result: 'needs review',
      notes: ['extraction returned 0 recipes'],
      qualityFlags: ['empty_result'],
    };
  }

  let hasValidRecipe = false;
  let allNonRecipe = true;
  const notes = [];
  const qualityFlags = new Set();

  for (const recipe of recipes) {
    const title = String(recipe?.title || '').trim();
    const description = String(recipe?.description || '').trim();
    const ingredients = Array.isArray(recipe?.ingredients) ? recipe.ingredients : [];
    const instructions = Array.isArray(recipe?.instructions) ? recipe.instructions : [];

    const ingredientTexts = ingredients
      .map((ing) => (typeof ing === 'string' ? ing : `${ing?.amount ?? ''} ${ing?.unit ?? ''} ${ing?.name ?? ing?.item ?? ''}`).trim())
      .filter(Boolean);
    const stepTexts = instructions
      .map((step) => (typeof step === 'string' ? step : String(step?.text ?? step?.description ?? step?.instruction ?? '')).trim())
      .filter(Boolean);

    const combinedText = [title, description, ...ingredientTexts.slice(0, 6), ...stepTexts.slice(0, 4)].join(' ');

    // Check non-recipe signals
    const matchedNonRecipe = NON_RECIPE_PATTERNS
      .filter((p) => p.regex.test(combinedText))
      .map((p) => p.category);
    const hasCulinarySignals = CULINARY_SIGNAL_REGEX.test(combinedText);

    // Treat as non-recipe if non-recipe pattern matches AND culinary signals are absent
    // (or if skincare/fitness/gardening/motivation dominates the title itself)
    const titleNonRecipe = NON_RECIPE_PATTERNS
      .filter((p) => p.regex.test(title))
      .map((p) => p.category);
    const looksNonRecipe =
      (titleNonRecipe.length > 0 && !CULINARY_SIGNAL_REGEX.test(title)) ||
      (matchedNonRecipe.length > 0 && !hasCulinarySignals);

    if (looksNonRecipe) {
      const cats = [...new Set([...titleNonRecipe, ...matchedNonRecipe])].join(', ');
      notes.push(`looks like non-recipe content (${cats})`);
      qualityFlags.add('non_recipe_content');
    } else {
      allNonRecipe = false;
    }

    // Structural completeness
    const hasEnoughIngredients = ingredientTexts.length >= 2;
    const hasEnoughSteps = stepTexts.length >= 1;
    if (!hasEnoughIngredients) {
      notes.push(`minimal/empty ingredients (${ingredientTexts.length})`);
      qualityFlags.add('minimal_ingredients');
    }
    if (!hasEnoughSteps) {
      notes.push(`empty instructions (${stepTexts.length})`);
      qualityFlags.add('empty_instructions');
    }

    if (!looksNonRecipe && hasEnoughIngredients && hasEnoughSteps) {
      hasValidRecipe = true;
    }

    // Quality oddities (flagged for spot-check even when valid)
    const hebrewCheckText = `${title} ${stepTexts.join(' ')}`;
    if (hebrewCheckText.trim().length > 0 && !HEBREW_CHAR_REGEX.test(hebrewCheckText)) {
      notes.push('wrong language / non-Hebrew output');
      qualityFlags.add('non_hebrew');
    }

    if (ingredientTexts.length > 0) {
      const withQuantities = ingredientTexts.filter((line) => QUANTITY_REGEX.test(line)).length;
      if (withQuantities === 0 || withQuantities / ingredientTexts.length < 0.35) {
        notes.push('missing quantities on most ingredients');
        qualityFlags.add('missing_quantities');
      }
    }

    const truncatedSteps = stepTexts.filter(
      (step) => step.endsWith('...') || step.endsWith('\u2026') || step.length < 8
    );
    if (truncatedSteps.length > 0) {
      notes.push('possible truncated or very short steps');
      qualityFlags.add('truncated_steps');
    }
  }

  const dedupedNotes = [...new Set(notes)];
  const result = hasValidRecipe && !allNonRecipe ? 'imported' : 'needs review';
  return {
    result,
    notes: dedupedNotes,
    qualityFlags: [...qualityFlags],
  };
}

/**
 * Safe HTTP JSON request helper using Node 22 built-in fetch.
 */
async function apiRequest({ apiBase, token, method, endpoint, body, timeoutMs = STANDARD_TIMEOUT_MS }) {
  const url = `${apiBase}${endpoint}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  try {
    const response = await fetch(url, {
      method,
      headers,
      body: payload,
      signal: controller.signal,
    });

    const rawText = await response.text();
    let json = null;
    if (rawText) {
      try {
        json = JSON.parse(rawText);
      } catch {
        json = null;
      }
    }

    return {
      ok: response.ok,
      status: response.status,
      json,
      rawText: rawText.slice(0, 500),
      timedOut: false,
      networkError: null,
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || err?.name === 'TimeoutError';
    return {
      ok: false,
      status: 0,
      json: null,
      rawText: '',
      timedOut: isAbort,
      networkError: isAbort ? `Request timed out after ${Math.round(timeoutMs / 1000)}s` : (err?.message || String(err)),
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractRecipesFromPayload(json) {
  if (!json || typeof json !== 'object') return [];
  if (Array.isArray(json.recipes) && json.recipes.length > 0) {
    return json.recipes.filter(Boolean);
  }
  if (json.recipe && typeof json.recipe === 'object') {
    return [json.recipe];
  }
  if (json.id && json.title && (Array.isArray(json.ingredients) || Array.isArray(json.instructions))) {
    return [json];
  }
  return [];
}

function summarizeRecipes(recipes, apiBase) {
  return (recipes || []).map((r) => {
    const id = String(r?.id || '').trim();
    return {
      id,
      title: String(r?.title || '(untitled)').trim(),
      sourceUrl: String(r?.sourceUrl || '').trim(),
      bookLink: id ? `${apiBase}/?recipe=${encodeURIComponent(id)}` : '',
      ingredientCount: Array.isArray(r?.ingredients) ? r.ingredients.length : 0,
      instructionCount: Array.isArray(r?.instructions) ? r.instructions.length : 0,
    };
  });
}

function buildRecipeIndexByCanonicalKey(recipes) {
  const map = new Map();
  for (const r of recipes || []) {
    const key = canonicalUrlKey(r?.sourceUrl || '');
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, []);
    }
    map.get(key).push(r);
  }
  return map;
}

function loadOrInitState(statePath, apiBase) {
  if (fs.existsSync(statePath)) {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.items)) {
      return parsed;
    }
  }

  return {
    version: 1,
    apiBase,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    account: null,
    quotaBefore: null,
    quotaAfter: null,
    recipeCountBefore: null,
    baselineRecipeIds: [],
    recipeCountAfter: null,
    stoppedDueToQuota: false,
    items: RAW_LINKS.map((rawUrl, idx) => {
      const normalized = normalizeUrl(rawUrl);
      const key = canonicalUrlKey(normalized);
      return {
        index: idx + 1,
        rawUrl,
        normalizedUrl: normalized,
        canonicalKey: key,
        jobId: buildJobId(idx + 1, key),
        status: 'pending',
        result: null, // 'imported' | 'failed' | 'needs review' | 'skipped'
        attempts: 0,
        persistedCount: 0,
        multiDish: false,
        recipes: [],
        notes: [],
        qualityFlags: [],
        error: null,
        updatedAt: null,
      };
    }),
  };
}

function saveState(statePath, state) {
  state.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  const tmpPath = `${statePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, statePath);
}

/**
 * Poll GET /api/v1/recipes/extraction-jobs/:jobId up to 4 times (4s apart)
 * while status === 'pending'.
 */
async function pollExtractionJob({ apiBase, token, jobId, secretToken }) {
  for (let poll = 1; poll <= JOB_POLL_ATTEMPTS; poll++) {
    const res = await apiRequest({
      apiBase,
      token,
      method: 'GET',
      endpoint: `/api/v1/recipes/extraction-jobs/${encodeURIComponent(jobId)}`,
      timeoutMs: STANDARD_TIMEOUT_MS,
    });

    if (res.ok && res.json) {
      const status = res.json.status;
      if (status === 'completed') {
        return { recovered: true, payload: res.json };
      }
      if (status === 'failed') {
        return {
          recovered: false,
          terminalJobError: sanitizeText(res.json.error || 'Background extraction job failed', secretToken),
        };
      }
      if (status === 'pending' && poll < JOB_POLL_ATTEMPTS) {
        console.log(`    [poll ${poll}/${JOB_POLL_ATTEMPTS}] job ${jobId} still pending; waiting ${JOB_POLL_INTERVAL_MS / 1000}s...`);
        await sleep(JOB_POLL_INTERVAL_MS);
        continue;
      }
      return { recovered: false, stillPending: status === 'pending' };
    }

    if (res.status === 404) {
      return { recovered: false, notFound: true };
    }

    if (poll < JOB_POLL_ATTEMPTS) {
      await sleep(JOB_POLL_INTERVAL_MS);
    }
  }
  return { recovered: false };
}

/**
 * Check POST /api/v1/sync/pull to verify whether recipes for canonicalKey were
 * already persisted in the background even if the HTTP call timed out.
 */
async function checkPersistedViaSyncPull({ apiBase, token, canonicalKey, baselineRecipeIdSet }) {
  const pullRes = await apiRequest({
    apiBase,
    token,
    method: 'POST',
    endpoint: '/api/v1/sync/pull',
    body: {},
    timeoutMs: STANDARD_TIMEOUT_MS,
  });

  if (!pullRes.ok || !Array.isArray(pullRes.json?.recipes)) {
    return null;
  }

  const matched = pullRes.json.recipes.filter((r) => {
    const key = canonicalUrlKey(r?.sourceUrl || '');
    return key === canonicalKey && !baselineRecipeIdSet.has(String(r?.id || ''));
  });

  return matched.length > 0 ? matched : null;
}

/**
 * Handle multiDish carousel extraction sequentially (1s pause between dishes).
 */
async function handleMultiDishExtraction({ apiBase, token, multiPayload, secretToken }) {
  const dishes = Array.isArray(multiPayload?.dishes) ? multiPayload.dishes : [];
  const allDishIds = dishes.map((d, i) => d?.dishId || `dish_${d?.slideIndex || i + 1}`);
  const collected = [];
  const dishErrors = [];

  for (let i = 0; i < dishes.length; i++) {
    const dish = dishes[i];
    if (i > 0) {
      await sleep(DISH_DELAY_MS);
    }

    console.log(`    [multi-dish ${i + 1}/${dishes.length}] extracting "${dish?.title || 'dish'}"...`);
    const dishRes = await apiRequest({
      apiBase,
      token,
      method: 'POST',
      endpoint: '/api/v1/recipes/extract-dish',
      body: {
        batchId: multiPayload.batchId,
        sourceUrl: multiPayload.sourceUrl,
        platform: multiPayload.platform,
        groupLabel: multiPayload.groupLabel,
        captionText: multiPayload.captionText,
        totalDishes: dishes.length,
        totalSelected: dishes.length,
        allDishIds,
        dish,
      },
      timeoutMs: EXTRACT_TIMEOUT_MS,
    });

    if (dishRes.status === 402 || dishRes.json?.error === 'QUOTA_EXCEEDED') {
      return { quotaExceeded: true, recipes: collected, dishErrors };
    }

    if (dishRes.ok && dishRes.json) {
      const dishRecipes = extractRecipesFromPayload(dishRes.json);
      if (dishRes.json.persistedToCloud === false && dishRecipes.length > 0) {
        await pushFallbackRecipes({ apiBase, token, recipes: dishRecipes });
      }
      collected.push(...dishRecipes);
    } else {
      const errMsg = sanitizeText(
        dishRes.json?.message || dishRes.json?.error || dishRes.networkError || `HTTP ${dishRes.status}`,
        secretToken
      );
      dishErrors.push(`dish ${i + 1} (${dish?.title || 'untitled'}): ${errMsg}`);
    }
  }

  return { quotaExceeded: false, recipes: collected, dishErrors };
}

async function pushFallbackRecipes({ apiBase, token, recipes, tombstones = [] }) {
  if (!Array.isArray(recipes) || recipes.length === 0) return false;
  const pushRes = await apiRequest({
    apiBase,
    token,
    method: 'POST',
    endpoint: '/api/v1/sync/push',
    body: tombstones.length > 0 ? { recipes, tombstones } : { recipes },
    timeoutMs: STANDARD_TIMEOUT_MS,
  });
  return Boolean(pushRes.ok);
}

/**
 * Execute extraction with polling recovery, sync/pull check, fallback push, and up to 3 attempts.
 */
async function processLinkExtraction({ apiBase, token, item, baselineRecipeIdSet, secretToken }) {
  let lastError = 'Unknown extraction error';
  let attemptsUsed = item.attempts || 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    attemptsUsed = attempt;
    console.log(`  [attempt ${attempt}/${MAX_ATTEMPTS}] POST /api/v1/recipes/extract (jobId=${item.jobId})`);

    const res = await apiRequest({
      apiBase,
      token,
      method: 'POST',
      endpoint: '/api/v1/recipes/extract',
      body: {
        sourceUrl: item.normalizedUrl,
        forceRefresh: false,
        jobId: item.jobId,
      },
      timeoutMs: EXTRACT_TIMEOUT_MS,
    });

    // Immediate stop on 402 QUOTA_EXCEEDED
    if (res.status === 402 || res.json?.error === 'QUOTA_EXCEEDED') {
      return {
        quotaExceeded: true,
        attempts: attemptsUsed,
        error: sanitizeText(res.json?.message || 'QUOTA_EXCEEDED (HTTP 402)', secretToken),
      };
    }

    // Immediate skip on NOT_A_RECIPE (do NOT waste 3 retries on non-recipe content)
    const isNotARecipe =
      res.json?.code === 'NOT_A_RECIPE' ||
      res.json?.error === 'NOT_A_RECIPE' ||
      /לא נמצא מתכון/.test(String(res.json?.message || ''));
    if (isNotARecipe) {
      const primaryMsg = String(res.json?.message || 'לא נמצא מתכון בתוכן הזה').trim();
      const subMsg = String(res.json?.subMessage || '').trim();
      const reasonCode = String(res.json?.reasonCode || '').trim();
      const reason = [primaryMsg, subMsg, reasonCode ? `[${reasonCode}]` : ''].filter(Boolean).join(' — ');
      return {
        ok: false,
        notARecipe: true,
        attempts: attemptsUsed,
        recipes: [],
        multiDish: false,
        extraNotes: [sanitizeText(reason, secretToken)],
        error: null,
      };
    }

    // Success path
    if (res.ok && res.json) {
      if (res.json.needsConfirmation === true && res.json.uncertainRecipe === true) {
        const reason = sanitizeText(
          [res.json.message || 'לא בטוח שזה מתכון', res.json.reason || ''].filter(Boolean).join(' — '),
          secretToken
        );
        return {
          ok: true,
          attempts: attemptsUsed,
          recipes: res.json.candidateRecipe ? [res.json.candidateRecipe] : [],
          multiDish: false,
          uncertainRecipe: true,
          extraNotes: [reason],
          error: null,
        };
      }
      if (res.json.multiDish === true && Array.isArray(res.json.dishes) && res.json.dishes.length > 0) {
        const multiResult = await handleMultiDishExtraction({
          apiBase,
          token,
          multiPayload: res.json,
          secretToken,
        });
        if (multiResult.quotaExceeded) {
          return {
            quotaExceeded: true,
            attempts: attemptsUsed,
            recipes: multiResult.recipes,
            multiDish: true,
            error: 'QUOTA_EXCEEDED during multi-dish extraction (HTTP 402)',
          };
        }
        return {
          ok: multiResult.recipes.length > 0,
          attempts: attemptsUsed,
          recipes: multiResult.recipes,
          multiDish: true,
          extraNotes: multiResult.dishErrors,
          error: multiResult.recipes.length === 0 ? (multiResult.dishErrors.join('; ') || 'No dishes extracted') : null,
        };
      }

      const recipes = extractRecipesFromPayload(res.json);
      const extraNotes = [];
      if (res.json.persistedToCloud === false && recipes.length > 0) {
        const pushed = await pushFallbackRecipes({ apiBase, token, recipes });
        extraNotes.push(pushed ? 'persisted via /sync/push fallback' : 'warning: /sync/push fallback failed');
      }
      return {
        ok: true,
        attempts: attemptsUsed,
        recipes,
        multiDish: false,
        extraNotes,
        error: null,
      };
    }

    // Error / timeout path
    const isRetryableHttp = res.status === 429 || res.status >= 500 || res.status === 0;
    const isTimeoutOrServerErr = res.timedOut || res.status >= 500 || res.status === 0;
    lastError = sanitizeText(
      res.json?.message || res.json?.error || res.networkError || `HTTP ${res.status}`,
      secretToken
    );

    if (isTimeoutOrServerErr) {
      console.log(`  [recovery] Timeout/server error (${lastError}); polling extraction job ${item.jobId}...`);
      const pollResult = await pollExtractionJob({
        apiBase,
        token,
        jobId: item.jobId,
        secretToken,
      });

      if (pollResult.recovered && pollResult.payload) {
        const jobPayload = pollResult.payload;
        if (jobPayload.multiDish && jobPayload.multiDishPayload && Array.isArray(jobPayload.multiDishPayload.dishes)) {
          console.log(`  [recovery] Job ${item.jobId} completed as multi-dish in background; extracting dishes...`);
          const multiResult = await handleMultiDishExtraction({
            apiBase,
            token,
            multiPayload: jobPayload.multiDishPayload,
            secretToken,
          });
          if (multiResult.quotaExceeded) {
            return {
              quotaExceeded: true,
              attempts: attemptsUsed,
              recipes: multiResult.recipes,
              multiDish: true,
              error: 'QUOTA_EXCEEDED during recovered multi-dish extraction (HTTP 402)',
            };
          }
          return {
            ok: multiResult.recipes.length > 0,
            attempts: attemptsUsed,
            recipes: multiResult.recipes,
            multiDish: true,
            extraNotes: ['recovered via extraction-jobs poll', ...multiResult.dishErrors],
            error: multiResult.recipes.length === 0 ? (multiResult.dishErrors.join('; ') || 'No dishes extracted') : null,
          };
        }

        const recoveredRecipes = extractRecipesFromPayload(jobPayload);
        if (recoveredRecipes.length > 0) {
          console.log(`  [recovery] Adopted ${recoveredRecipes.length} recipe(s) from completed job ${item.jobId}`);
          const extraNotes = ['recovered via extraction-jobs poll'];
          if (jobPayload.persistedToCloud === false) {
            const pushed = await pushFallbackRecipes({ apiBase, token, recipes: recoveredRecipes });
            extraNotes.push(pushed ? 'persisted via /sync/push fallback' : 'warning: /sync/push fallback failed');
          }
          return {
            ok: true,
            attempts: attemptsUsed,
            recipes: recoveredRecipes,
            multiDish: false,
            extraNotes,
            error: null,
          };
        }
      }

      // Secondary safety check via /sync/pull before retrying to avoid duplicate work
      const pulledMatches = await checkPersistedViaSyncPull({
        apiBase,
        token,
        canonicalKey: item.canonicalKey,
        baselineRecipeIdSet,
      });
      if (pulledMatches && pulledMatches.length > 0) {
        console.log(`  [recovery] Found ${pulledMatches.length} newly persisted recipe(s) via /sync/pull`);
        return {
          ok: true,
          attempts: attemptsUsed,
          recipes: pulledMatches,
          multiDish: pulledMatches.length > 1,
          extraNotes: ['recovered via /sync/pull check'],
          error: null,
        };
      }
    }

    // Wait before retrying if attempts remain
    if (attempt < MAX_ATTEMPTS) {
      const waitMs = isRetryableHttp ? BACKOFF_MS[Math.min(attempt - 1, BACKOFF_MS.length - 1)] : 3000;
      console.log(`  [retry] Attempt ${attempt} failed (${lastError}); backing off ${waitMs / 1000}s...`);
      await sleep(waitMs);
    }
  }

  return {
    ok: false,
    attempts: attemptsUsed,
    recipes: [],
    multiDish: false,
    extraNotes: [],
    error: lastError,
  };
}

function escapeCsvCell(value) {
  const str = String(value ?? '');
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeMdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function writeReports({ outDir, state, dryRun }) {
  fs.mkdirSync(outDir, { recursive: true });
  const mdPath = path.join(outDir, 'import-report.md');
  const csvPath = path.join(outDir, 'import-report.csv');

  const counts = {
    imported: 0,
    'not a recipe': 0,
    failed: 0,
    'needs review': 0,
    skipped: 0,
    pending: 0,
  };

  let totalNewRecipesPersisted = 0;
  let multiDishLinks = 0;
  const importedSpotCheck = [];
  const qualityOddities = [];

  for (const item of state.items) {
    const r = item.result || 'pending';
    counts[r] = (counts[r] || 0) + 1;

    if (item.result === 'imported' || item.result === 'needs review') {
      totalNewRecipesPersisted += Number(item.persistedCount || 0);
      if (item.multiDish) multiDishLinks++;
    }

    if (item.result === 'imported') {
      for (const rec of item.recipes || []) {
        importedSpotCheck.push({
          index: item.index,
          title: rec.title,
          id: rec.id,
          ingredients: rec.ingredientCount,
          steps: rec.instructionCount,
        });
      }
    }

    if ((item.qualityFlags && item.qualityFlags.length > 0) || item.result === 'needs review') {
      const titles = (item.recipes || []).map((r) => r.title).join(' | ') || '(no recipe)';
      qualityOddities.push({
        index: item.index,
        result: item.result,
        titles,
        notes: (item.notes || []).join('; '),
      });
    }
  }

  const beforeCount = state.recipeCountBefore;
  const afterCount = state.recipeCountAfter;
  const actualDelta =
    typeof beforeCount === 'number' && typeof afterCount === 'number'
      ? afterCount - beforeCount
      : null;

  // Build CSV (UTF-8 with BOM for clean Hebrew rendering in Excel)
  const csvHeader = ['#', 'URL', 'result', 'recipe title', 'recipe id/link in book', 'attempts', 'error/notes'];
  const csvLines = [csvHeader.map(escapeCsvCell).join(',')];

  for (const item of state.items) {
    const titles = (item.recipes || []).map((r) => r.title).join(' ; ');
    const idsAndLinks = (item.recipes || [])
      .map((r) => (r.bookLink ? `${r.id} (${r.bookLink})` : r.id))
      .filter(Boolean)
      .join(' ; ');
    const noteParts = [...(item.notes || [])];
    if (item.error) noteParts.push(`ERROR: ${item.error}`);

    csvLines.push(
      [
        item.index,
        item.rawUrl,
        item.result || 'pending',
        titles,
        idsAndLinks,
        item.attempts ?? 0,
        noteParts.join(' | '),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  fs.writeFileSync(csvPath, `\uFEFF${csvLines.join('\n')}\n`, 'utf8');

  // Build Markdown report
  const md = [];
  md.push(`# Bulk Recipe Import Report${dryRun ? ' (DRY RUN)' : ''}`);
  md.push('');
  md.push(`- **Generated At**: ${new Date().toISOString()}`);
  md.push(`- **API Base**: ${state.apiBase}`);
  if (state.account) {
    md.push(
      `- **Account**: \`${state.account.userId}\` (${state.account.maskedEmail}) | Pro: \`${state.account.isPro}\` (\`${state.account.proTier}\`)`
    );
  }
  if (state.stoppedDueToQuota) {
    md.push(`- **Warning**: Run stopped early due to quota limit (HTTP 402 \`QUOTA_EXCEEDED\`).`);
  }
  md.push('');

  md.push('## Summary Totals');
  md.push('');
  md.push('| Metric | Value |');
  md.push('| --- | ---: |');
  md.push(`| Total links in batch | ${state.items.length} |`);
  md.push(`| Imported | ${counts.imported} |`);
  md.push(`| Not a recipe | ${counts['not a recipe']} |`);
  md.push(`| Needs review | ${counts['needs review']} |`);
  md.push(`| Skipped (duplicates) | ${counts.skipped} |`);
  md.push(`| Failed | ${counts.failed} |`);
  if (counts.pending > 0) {
    md.push(`| Pending / not run | ${counts.pending} |`);
  }
  md.push(`| Total new recipes persisted | ${totalNewRecipesPersisted} |`);
  md.push(`| Multi-dish carousel links | ${multiDishLinks} |`);
  md.push('');

  md.push('## Quota & Book Integrity');
  md.push('');
  md.push('| Check | Before | After | Delta / Status |');
  md.push('| --- | --- | --- | --- |');
  const qBefore = state.quotaBefore
    ? `used ${state.quotaBefore.used} / ${state.quotaBefore.totalLimit} (remaining ${state.quotaBefore.remaining})`
    : 'n/a';
  const qAfter = state.quotaAfter
    ? `used ${state.quotaAfter.used} / ${state.quotaAfter.totalLimit} (remaining ${state.quotaAfter.remaining})`
    : 'n/a';
  const qDelta =
    state.quotaBefore && state.quotaAfter
      ? `+${state.quotaAfter.used - state.quotaBefore.used} used`
      : 'n/a';
  md.push(`| Quota | ${qBefore} | ${qAfter} | ${qDelta} |`);

  let integrityStatus = 'n/a (dry run)';
  if (!dryRun && actualDelta !== null) {
    if (actualDelta === totalNewRecipesPersisted) {
      integrityStatus = `PASS (+${actualDelta} recipes; additive-only verified${multiDishLinks > 0 ? `, includes ${multiDishLinks} multi-dish link(s)` : ''})`;
    } else {
      integrityStatus = `MISMATCH (book delta +${actualDelta} vs tracked +${totalNewRecipesPersisted})`;
    }
  }
  md.push(
    `| Personal book recipe count | ${beforeCount ?? 'n/a'} | ${afterCount ?? 'n/a'} | ${integrityStatus} |`
  );
  md.push('');

  md.push('## Per-Link Results (1-34)');
  md.push('');
  md.push('| # | URL | Result | Recipe Title | Recipe ID / Link in Book | Attempts | Error / Notes |');
  md.push('| ---: | --- | --- | --- | --- | ---: | --- |');
  for (const item of state.items) {
    const titles = (item.recipes || []).map((r) => r.title).join(' ; ') || '-';
    const idsAndLinks =
      (item.recipes || [])
        .map((r) => (r.bookLink ? `\`${r.id}\` ([open](${r.bookLink}))` : `\`${r.id}\``))
        .filter(Boolean)
        .join(' ; ') || '-';
    const noteParts = [...(item.notes || [])];
    if (item.error) noteParts.push(`ERROR: ${item.error}`);
    const notesStr = noteParts.join(' ; ') || '-';

    md.push(
      `| ${item.index} | ${escapeMdCell(item.rawUrl)} | ${escapeMdCell(item.result || 'pending')} | ${escapeMdCell(titles)} | ${escapeMdCell(idsAndLinks)} | ${item.attempts ?? 0} | ${escapeMdCell(notesStr)} |`
    );
  }
  md.push('');

  md.push('## Imported Recipe Titles (Spot-Check List)');
  md.push('');
  if (importedSpotCheck.length === 0) {
    md.push('_No imported recipes recorded._');
  } else {
    for (const rec of importedSpotCheck) {
      md.push(
        `- **#${rec.index}** — ${rec.title} (\`${rec.id}\`, ${rec.ingredients} ingredients, ${rec.steps} steps)`
      );
    }
  }
  md.push('');

  md.push('## Quality Oddities & Items Needing Review');
  md.push('');
  if (qualityOddities.length === 0) {
    md.push('_No quality oddities or review items flagged._');
  } else {
    for (const odd of qualityOddities) {
      md.push(`- **#${odd.index}** (\`${odd.result}\`) — ${odd.titles}: ${odd.notes || 'flagged for review'}`);
    }
  }
  md.push('');

  fs.writeFileSync(mdPath, md.join('\n'), 'utf8');
  return { mdPath, csvPath, counts, totalNewRecipesPersisted, actualDelta };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = (process.env.MYRECIPES_AUTH_TOKEN || '').trim();
  if (!token) {
    console.error('ERROR: Missing MYRECIPES_AUTH_TOKEN environment variable. Aborting.');
    process.exit(1);
  }

  const outDir = path.resolve(args.outDir);
  const statePath = path.join(outDir, 'import-state.json');
  const state = loadOrInitState(statePath, args.apiBase);
  state.apiBase = args.apiBase;

  console.log('=== MyRecipesApp Bulk Import Runner ===');
  console.log(`Mode:     ${args.dryRun ? 'DRY RUN (no /extract calls)' : 'LIVE IMPORT'}`);
  console.log(`API Base: ${args.apiBase}`);
  console.log(`Out Dir:  ${outDir}`);
  if (args.only) {
    console.log(`Filter:   --only ${[...args.only].sort((a, b) => a - b).join(',')}`);
  }
  console.log('');

  // 1. Auth & Quota Verification Gate
  console.log('[1/4] Verifying authentication and quota via GET /api/v1/auth/me...');
  const meRes = await apiRequest({
    apiBase: args.apiBase,
    token,
    method: 'GET',
    endpoint: '/api/v1/auth/me',
  });

  if (!meRes.ok || !meRes.json?.user) {
    const errMsg = sanitizeText(
      meRes.json?.error || meRes.json?.message || meRes.networkError || `HTTP ${meRes.status}`,
      token
    );
    console.error(`ERROR: Auth verification failed: ${errMsg}`);
    process.exit(1);
  }

  const user = meRes.json.user;
  const usage = meRes.json.usage || {};
  const userId = String(user.userId || '').trim();

  if (!userId || userId.startsWith('anon_') || userId.startsWith('usr_guest_')) {
    console.error(
      `ERROR: Authenticated account "${userId || '(empty)'}" is not a personal account (guest/anonymous tokens are blocked).`
    );
    process.exit(1);
  }

  const isPro = Boolean(user.isPro || usage.isPro);
  const proTier = String(user.proTier || usage.tier || (isPro ? 'pro' : 'free'));
  const maskedEmail = maskEmail(user.email);

  state.account = { userId, maskedEmail, isPro, proTier };
  if (!state.quotaBefore) {
    state.quotaBefore = {
      used: Number(usage.used ?? 0),
      remaining: Number(usage.remaining ?? 0),
      totalLimit: Number(usage.totalLimit ?? 0),
      isPro,
      period: usage.period || null,
    };
  }

  console.log(
    `  Account: userId=${userId} | email=${maskedEmail} | isPro=${isPro} | proTier=${proTier}`
  );
  console.log(
    `  Quota:   used=${usage.used ?? 0} | remaining=${usage.remaining ?? 0} | totalLimit=${usage.totalLimit ?? 0}`
  );

  // 2. Pull baseline personal book
  console.log('[2/4] Pulling personal recipe book via POST /api/v1/sync/pull...');
  const pullRes = await apiRequest({
    apiBase: args.apiBase,
    token,
    method: 'POST',
    endpoint: '/api/v1/sync/pull',
    body: {},
  });

  if (!pullRes.ok || !Array.isArray(pullRes.json?.recipes)) {
    const errMsg = sanitizeText(
      pullRes.json?.error || pullRes.json?.message || pullRes.networkError || `HTTP ${pullRes.status}`,
      token
    );
    console.error(`ERROR: Baseline /api/v1/sync/pull failed: ${errMsg}`);
    process.exit(1);
  }

  const baselineRecipes = pullRes.json.recipes;
  if (state.recipeCountBefore === null) {
    state.recipeCountBefore = baselineRecipes.length;
    state.baselineRecipeIds = baselineRecipes.map((r) => String(r?.id || '')).filter(Boolean);
  }
  const baselineRecipeIdSet = new Set(state.baselineRecipeIds || []);
  const bookByCanonicalKey = buildRecipeIndexByCanonicalKey(baselineRecipes);

  console.log(`  Personal book baseline: ${baselineRecipes.length} recipes (recorded start count: ${state.recipeCountBefore})`);

  // Fetch durable deletion tombstones so previously deleted links are not re-imported
  const tombstoneUrlHashes = new Set();
  const tombRes = await apiRequest({
    apiBase: args.apiBase,
    token,
    method: 'GET',
    endpoint: '/api/v1/sync/tombstones',
  });
  if (tombRes.ok && Array.isArray(tombRes.json?.tombstones)) {
    for (const t of tombRes.json.tombstones) {
      if (t && typeof t.sourceUrlHash === 'string' && t.sourceUrlHash.trim()) {
        tombstoneUrlHashes.add(t.sourceUrlHash.trim());
      }
    }
    console.log(`  Active deletion tombstones: ${tombRes.json.tombstones.length} (${tombstoneUrlHashes.size} URL hashes)`);
  } else {
    console.warn(`  Warning: Could not fetch /api/v1/sync/tombstones (HTTP ${tombRes.status}); continuing without tombstone filter.`);
  }

  // Track canonical keys already seen earlier in this batch (from prior runs or earlier indices)
  const batchSeenByKey = new Map();
  for (const item of state.items) {
    if (item.result === 'imported' || item.result === 'needs review') {
      if (item.canonicalKey && !batchSeenByKey.has(item.canonicalKey)) {
        batchSeenByKey.set(item.canonicalKey, item);
      }
    }
  }

  // Determine candidates to process in this run
  const targetItems = state.items.filter((item) => {
    if (args.only && !args.only.has(item.index)) return false;
    // Preserve already-finalized non-failed items across resumes
    if (
      item.result === 'imported' ||
      item.result === 'needs review' ||
      item.result === 'skipped' ||
      item.result === 'not a recipe'
    ) {
      return false;
    }
    return true;
  });

  // Pre-calculate how many will actually require extraction calls (for quota capping)
  const plannedActions = [];
  const drySeenKeys = new Set(batchSeenByKey.keys());

  for (const item of targetItems) {
    const pre = preClassifyUrl(item.rawUrl);
    if (pre.skip) {
      plannedActions.push({ item, action: 'pre-skip', pre });
      continue;
    }

    const rawHash = hashRecipeSourceUrl(item.rawUrl);
    const normHash = hashRecipeSourceUrl(item.normalizedUrl);
    if ((rawHash && tombstoneUrlHashes.has(rawHash)) || (normHash && tombstoneUrlHashes.has(normHash))) {
      plannedActions.push({ item, action: 'skip-tombstone' });
      continue;
    }

    const existingInBook = bookByCanonicalKey.get(item.canonicalKey);
    if (existingInBook && existingInBook.length > 0) {
      plannedActions.push({ item, action: 'dedupe-book', existing: existingInBook });
      continue;
    }

    if (drySeenKeys.has(item.canonicalKey)) {
      plannedActions.push({ item, action: 'dedupe-batch', existingItem: batchSeenByKey.get(item.canonicalKey) });
      continue;
    }

    drySeenKeys.add(item.canonicalKey);
    plannedActions.push({ item, action: 'extract' });
  }

  const extractableCount = plannedActions.filter((p) => p.action === 'extract').length;
  let extractionCap = extractableCount;
  if (!isPro) {
    const remaining = Math.max(0, Number(usage.remaining ?? 0));
    if (remaining < extractableCount) {
      extractionCap = remaining;
      console.log(
        `  [QUOTA CAP] Non-Pro account has ${remaining} remaining extraction(s) for ${extractableCount} pending link(s). Strictly capping to ${extractionCap}.`
      );
    }
  }

  // Dry-run summary & exit
  if (args.dryRun) {
    console.log('\n[3/4] Dry-run execution plan (no /extract calls will be made):');
    let extractOrder = 0;
    for (const plan of plannedActions) {
      const { item, action } = plan;
      if (action === 'pre-skip') {
        console.log(`  #${String(item.index).padStart(2, ' ')} [NEEDS REVIEW - PRE-SKIP] ${item.rawUrl} -> ${plan.pre.reason}`);
      } else if (action === 'skip-tombstone') {
        console.log(`  #${String(item.index).padStart(2, ' ')} [SKIP - TOMBSTONED] ${item.rawUrl}`);
      } else if (action === 'dedupe-book') {
        const first = plan.existing[0];
        console.log(`  #${String(item.index).padStart(2, ' ')} [SKIP - DUPLICATE IN BOOK] ${item.rawUrl} -> existing "${first?.title}" (${first?.id})`);
      } else if (action === 'dedupe-batch') {
        console.log(`  #${String(item.index).padStart(2, ' ')} [SKIP - DUPLICATE IN BATCH] ${item.rawUrl}`);
      } else {
        extractOrder++;
        const cappedTag = extractOrder > extractionCap ? 'CAPPED BY QUOTA' : 'EXTRACT';
        console.log(`  #${String(item.index).padStart(2, ' ')} [${cappedTag}] ${item.normalizedUrl} (key=${item.canonicalKey}, jobId=${item.jobId})`);
      }
    }
    const alreadyDone = state.items.length - targetItems.length;
    console.log(
      `\nDry-run summary: ${alreadyDone} already finalized, ${plannedActions.filter((p) => p.action === 'pre-skip').length} pre-skipped, ${plannedActions.filter((p) => p.action.startsWith('dedupe')).length} duplicates, ${extractableCount} to extract (cap: ${extractionCap}).`
    );
    saveState(statePath, state);
    const report = writeReports({ outDir, state, dryRun: true });
    console.log(`Wrote state & dry-run reports to:\n  - ${statePath}\n  - ${report.mdPath}\n  - ${report.csvPath}`);
    return;
  }

  // 3. Live sequential execution
  console.log(`\n[3/4] Processing ${plannedActions.length} pending link(s) (extraction cap: ${extractionCap})...`);
  let extractionsStarted = 0;
  let lastExtractStartTs = 0;

  for (const plan of plannedActions) {
    const { item, action } = plan;

    if (action === 'pre-skip') {
      item.status = 'done';
      item.result = plan.pre.result;
      item.attempts = 0;
      item.persistedCount = 0;
      item.notes = [plan.pre.reason];
      item.error = null;
      item.updatedAt = new Date().toISOString();
      console.log(`#${item.index} -> needs review (${plan.pre.reason})`);
      saveState(statePath, state);
      continue;
    }

    if (action === 'skip-tombstone') {
      item.status = 'done';
      item.result = 'skipped';
      item.attempts = 0;
      item.persistedCount = 0;
      item.notes = ['skipped (matches deleted recipe tombstone)'];
      item.error = null;
      item.updatedAt = new Date().toISOString();
      console.log(`#${item.index} -> skipped (matches deleted recipe tombstone)`);
      saveState(statePath, state);
      continue;
    }

    if (action === 'dedupe-book') {
      item.status = 'done';
      item.result = 'skipped';
      item.attempts = 0;
      item.persistedCount = 0;
      item.recipes = summarizeRecipes(plan.existing, args.apiBase);
      item.notes = ['duplicate (already in personal book)'];
      item.error = null;
      item.updatedAt = new Date().toISOString();
      console.log(`#${item.index} -> skipped (duplicate in personal book: "${item.recipes[0]?.title || ''}")`);
      saveState(statePath, state);
      continue;
    }

    if (action === 'dedupe-batch' || batchSeenByKey.has(item.canonicalKey)) {
      const prior = batchSeenByKey.get(item.canonicalKey);
      item.status = 'done';
      item.result = 'skipped';
      item.attempts = 0;
      item.persistedCount = 0;
      item.recipes = prior?.recipes || [];
      item.notes = [`duplicate (already processed at #${prior?.index ?? '?'})`];
      item.error = null;
      item.updatedAt = new Date().toISOString();
      console.log(`#${item.index} -> skipped (duplicate in batch of #${prior?.index ?? '?'})`);
      saveState(statePath, state);
      continue;
    }

    if (extractionsStarted >= extractionCap) {
      console.log(`#${item.index} -> paused (reached non-Pro quota cap of ${extractionCap})`);
      break;
    }

    // Enforce 3.5s delay between extraction starts
    if (lastExtractStartTs > 0) {
      const elapsed = Date.now() - lastExtractStartTs;
      if (elapsed < START_DELAY_MS) {
        await sleep(START_DELAY_MS - elapsed);
      }
    }

    extractionsStarted++;
    lastExtractStartTs = Date.now();
    console.log(`\n#${item.index}/${state.items.length} Extracting ${item.normalizedUrl}`);

    const outcome = await processLinkExtraction({
      apiBase: args.apiBase,
      token,
      item,
      baselineRecipeIdSet,
      secretToken: token,
    });

    if (outcome.quotaExceeded) {
      state.stoppedDueToQuota = true;
      item.status = 'failed';
      item.result = 'failed';
      item.attempts = outcome.attempts;
      item.error = outcome.error;
      item.notes = ['stopped run due to HTTP 402 QUOTA_EXCEEDED'];
      item.updatedAt = new Date().toISOString();
      saveState(statePath, state);
      console.error(`#${item.index} -> QUOTA_EXCEEDED (HTTP 402). Stopping entire run immediately.`);
      break;
    }

    item.attempts = outcome.attempts;
    item.multiDish = Boolean(outcome.multiDish);

    if (outcome.notARecipe) {
      item.status = 'done';
      item.result = 'not a recipe';
      item.recipes = [];
      item.persistedCount = 0;
      item.notes = [...(outcome.extraNotes || ['not a recipe'])];
      item.qualityFlags = ['not_a_recipe'];
      item.error = null;
      item.updatedAt = new Date().toISOString();
      console.log(`#${item.index} -> not a recipe (${item.notes.join(' ; ')})`);
      saveState(statePath, state);
      continue;
    }

    if (outcome.uncertainRecipe) {
      item.status = 'done';
      item.result = 'needs review';
      item.recipes = summarizeRecipes(outcome.recipes, args.apiBase);
      item.persistedCount = 0;
      item.notes = [...(outcome.extraNotes || ['uncertain recipe — not persisted automatically'])];
      item.qualityFlags = ['uncertain_recipe'];
      item.error = null;
      item.updatedAt = new Date().toISOString();
      console.log(`#${item.index} -> needs review (uncertain recipe: ${item.notes.join(' ; ')})`);
      saveState(statePath, state);
      continue;
    }

    if (outcome.ok) {
      const classification = classifyExtractedRecipes(outcome.recipes);
      item.status = 'done';
      item.result = classification.result;
      item.recipes = summarizeRecipes(outcome.recipes, args.apiBase);
      item.persistedCount = item.recipes.length;
      item.notes = [...(outcome.extraNotes || []), ...classification.notes];
      item.qualityFlags = classification.qualityFlags;
      item.error = null;
      item.updatedAt = new Date().toISOString();

      batchSeenByKey.set(item.canonicalKey, item);
      const titlesPreview = item.recipes.map((r) => r.title).join(' | ');
      console.log(`#${item.index} -> ${item.result} (${item.persistedCount} recipe(s): ${titlesPreview})`);
    } else {
      item.status = 'failed';
      item.result = 'failed';
      item.recipes = [];
      item.persistedCount = 0;
      item.notes = [...(outcome.extraNotes || [])];
      item.qualityFlags = [];
      item.error = outcome.error || 'Extraction failed after 3 attempts';
      item.updatedAt = new Date().toISOString();
      console.error(`#${item.index} -> failed after ${item.attempts} attempt(s): ${item.error}`);
    }

    saveState(statePath, state);
  }

  // 4. Final Verification & Reports
  console.log('\n[4/4] Running final quota & book integrity verification...');
  const finalMe = await apiRequest({
    apiBase: args.apiBase,
    token,
    method: 'GET',
    endpoint: '/api/v1/auth/me',
  });
  if (finalMe.ok && finalMe.json?.usage) {
    const u = finalMe.json.usage;
    state.quotaAfter = {
      used: Number(u.used ?? 0),
      remaining: Number(u.remaining ?? 0),
      totalLimit: Number(u.totalLimit ?? 0),
      isPro: Boolean(finalMe.json.user?.isPro || u.isPro),
      period: u.period || null,
    };
  }

  const finalPull = await apiRequest({
    apiBase: args.apiBase,
    token,
    method: 'POST',
    endpoint: '/api/v1/sync/pull',
    body: {},
  });
  if (finalPull.ok && Array.isArray(finalPull.json?.recipes)) {
    state.recipeCountAfter = finalPull.json.recipes.length;
    const afterIdSet = new Set(finalPull.json.recipes.map((r) => String(r?.id || '')));
    const missingBaseline = (state.baselineRecipeIds || []).filter((id) => !afterIdSet.has(id));
    if (missingBaseline.length > 0) {
      console.error(`WARNING: ${missingBaseline.length} baseline recipe ID(s) not present in final pull!`);
    }
  }

  saveState(statePath, state);
  const report = writeReports({ outDir, state, dryRun: false });

  console.log('\n=== Bulk Import Complete ===');
  console.log(
    `Totals: imported=${report.counts.imported}, not_a_recipe=${report.counts['not a recipe']}, needs_review=${report.counts['needs review']}, skipped=${report.counts.skipped}, failed=${report.counts.failed}, pending=${report.counts.pending}`
  );
  console.log(
    `Book count: before=${state.recipeCountBefore}, after=${state.recipeCountAfter}, delta=${report.actualDelta}, trackedNew=${report.totalNewRecipesPersisted}`
  );
  console.log(`Files written:\n  - ${statePath}\n  - ${report.mdPath}\n  - ${report.csvPath}`);
}

main().catch((err) => {
  const token = (process.env.MYRECIPES_AUTH_TOKEN || '').trim();
  console.error('FATAL:', sanitizeText(err?.stack || err?.message || String(err), token));
  process.exit(1);
});
