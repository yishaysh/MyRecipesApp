/**
 * Ingredient Substitution Engine
 * Standalone, zero-dependency ESM module for Hebrew ingredient normalization,
 * clean fraction formatting, static culinary substitutions, category fallbacks,
 * kosher conflict detection, and AI-backed fallback with localStorage caching.
 */

import {
  SUBSTITUTION_TAG_LABELS,
  KOSHER_LABELS,
  STATIC_SUBSTITUTIONS,
  CATEGORY_FALLBACKS,
} from './ingredient-substitutions-data.js';

export {
  SUBSTITUTION_TAG_LABELS,
  KOSHER_LABELS,
  STATIC_SUBSTITUTIONS,
  CATEGORY_FALLBACKS,
};

export const AI_CACHE_STORAGE_KEY = 'myrecipes_sub_ai_cache_v1';
const AI_CACHE_MAX_ENTRIES = 120;
const AI_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const AI_FETCH_TIMEOUT_MS = 16000;

const NIQQUD_REGEX = /[\u0591-\u05C7]/g;
const PARENTHETICAL_REGEX = /\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g;
const QUOTES_REGEX = /["'״׳`]/g;
const PUNCTUATION_REGEX = /[,.;:!?/\\\-–—_*+~|•·()[\]{}]/g;
const QUANTITY_REGEX = /(?:\d+(?:[.,/]\d+)?|[½¼¾⅓⅔⅛⅜⅝⅞])/g;

const LEADING_UNITS = new Set([
  'כוס', 'כוסות', 'כף', 'כפות', 'כפית', 'כפיות',
  'גרם', 'גר', 'קג', 'קילו', 'קילוגרם', 'מל', 'ליטר', 'ליטרים',
  'יחידה', 'יחידות', 'יח', 'חבילה', 'חבילות', 'חב', 'קורט', 'חופן',
  'פרוסה', 'פרוסות', 'קופסה', 'קופסא', 'מיכל', 'מיכלים', 'גביע', 'גביעים',
  'שקית', 'שקיות', 'בקבוק', 'כמות', 'של', 'שן', 'שיני', 'גבעול', 'גבעולי',
  'ענף', 'ענפי', 'פחית', 'פחיות', 'קוביות', 'קובייה', 'ראש', 'ראשי',
]);

const PREP_NOISE_WORDS = new Set([
  'רכה', 'רך', 'מומסת', 'מומס', 'מלוחה', 'מלוח', 'מתוקה', 'קרה', 'קר',
  'חם', 'חמה', 'פושר', 'פושרת', 'טרי', 'טרייה', 'טריים', 'טריות', 'סחוט', 'סחוטה',
  'מגורד', 'מגורדת', 'מגורדים', 'מגורדות', 'קצוץ', 'קצוצה', 'קצוצים', 'קצוצות',
  'גדול', 'גדולה', 'גדולות', 'גדולים', 'קטן', 'קטנה', 'קטנות', 'קטנים',
  'בינוני', 'בינונית', 'בינוניים', 'בינוניות', 'בטמפרטורת', 'החדר', 'חדר',
  'ללא', 'מלח', 'כתית', 'מעולה', 'דק', 'דקה', 'דקים', 'דקות', 'גס', 'גסה', 'גסים', 'גסות',
  'מגורען', 'טבעי', 'טבעית', 'גולמית', 'גולמי', 'יבש', 'יבשה', 'יבשים', 'יבשות',
  'גרוס', 'גרוסה', 'גרוסים', 'גרוסות', 'מבושל', 'מבושלת', 'מבושלים', 'מבושלות',
  'פרוס', 'פרוסה', 'פרוסים', 'פרוסות', 'שלם', 'שלמה', 'שלמים', 'שלמות',
  'קלוי', 'קלויה', 'קלויים', 'קלויות', 'טחון', 'טחונה', 'טחונים', 'טחונות',
  'קלוף', 'קלופה', 'קלופים', 'קלופות', 'מושרה', 'מושרים', 'מקורר', 'מקוררת',
  'מסונן', 'מסוננת', 'מוקצפת', 'להקצפה', 'לבישול', 'לאפייה', 'לאפיה', 'לטיגון',
]);

// Words starting with 'ה' as part of their root (must not strip leading 'ה')
const HE_PREFIX_ALLOWLIST = new Set(['הל', 'הודו', 'היביסקוס', 'המבורגר', 'הולנדי', 'הודי']);

function basicClean(str) {
  return String(str || '')
    .replace(NIQQUD_REGEX, '')
    .replace(QUOTES_REGEX, '')
    .replace(PUNCTUATION_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// Build fast synonym/key lookup index from STATIC_SUBSTITUTIONS
const SYNONYM_INDEX = new Map();
for (const [canonicalKey, entry] of Object.entries(STATIC_SUBSTITUTIONS)) {
  const cleanedKey = basicClean(canonicalKey);
  if (cleanedKey) {
    SYNONYM_INDEX.set(cleanedKey, canonicalKey);
  }
  if (entry && Array.isArray(entry.synonyms)) {
    for (const syn of entry.synonyms) {
      const cleanedSyn = basicClean(syn);
      if (cleanedSyn && !SYNONYM_INDEX.has(cleanedSyn)) {
        SYNONYM_INDEX.set(cleanedSyn, canonicalKey);
      }
    }
  }
}

// Ordered multi-word / domain rules checked when direct lookup doesn't hit
const EXACT_SYNONYM_RULES = [
  [/^(?:חמאה|חמאת)\b.*(?:רכה|מלוחה|מומסת|ללא מלח|רגילה)?$/, 'חמאה'],
  [/^שמנת\s+(?:מתוקה\s+)?להקצפה$/, 'שמנת מתוקה'],
  [/^שמנת\s+(?:מתוקה\s+)?לבישול$/, 'שמנת לבישול'],
  [/^שמנת\s+מתוקה.*$/, 'שמנת מתוקה'],
  [/^שמנת\s+חמוצה.*$/, 'שמנת חמוצה'],
  [/^(?:גבינת\s+שמנת|שמנת\s+גבינה|גבינה\s+שמנה|פילדלפיה|נפוליאון).*$/, 'גבינת שמנת'],
  [/^(?:רוויון|ריוויון|באטרמילק).*$/, 'רוויון'],
  [/^(?:סוכר\s+חום|סוכר\s+דמררה|דמררה).*$/, 'סוכר חום'],
  [/^(?:סוכר\s+לבן|סוכר\s+דק|סוכר\s+מגורען|סוכר\s+קנים)$/, 'סוכר'],
  [/^(?:קמח\s+לבן|קמח\s+חיטה|קמח\s+רב\s+תכליתי|קמח\s+רגיל)$/, 'קמח'],
  [/^אבקת\s+אפי[יה]ה?$/, 'אבקת אפייה'],
  [/^(?:אבקת\s+)?סודה\s+לשתי[יה]ה?$/, 'סודה לשתייה'],
  [/^(?:שמרים\s+יבשים|שמרים\s+טריים|שמרים\s+אינסטנט|שמרית)$/, 'שמרים'],
  [/^שמן\s+זית.*$/, 'שמן זית'],
  [/^שמן\s+(?:קנולה|חמניות|תירס|צמחי|סויה|זרעי\s+ענבים)$/, 'שמן'],
  [/^(?:פירורי\s+לחם|פרורי\s+לחם|פנקו).*$/, 'פירורי לחם'],
  [/^(?:מיץ\s+לימון|מיץ\s+מלימון).*$/, 'מיץ לימון'],
  [/^יין\s+לבן.*$/, 'יין לבן'],
  [/^יין\s+אדום.*$/, 'יין אדום'],
  [/^טחינה.*$/, 'טחינה'],
  [/^(?:יוגורט|יוגורטים|אשל|גיל|לבן).*$/, 'יוגורט'],
  [/^(?:קורנפלור|עמילן\s+תירס)$/, 'קורנפלור'],
  [/^דבש.*$/, 'דבש'],
  [/^חלב\s+(?:פרה|רגיל|טרי|3%|1%|דל\s+שומן)$/, 'חלב'],
];

const SINGLE_WORD_SYNONYMS = {
  ביצים: 'ביצה',
  ביצת: 'ביצה',
  חלמונים: 'חלמון ביצה',
  חלמון: 'חלמון ביצה',
  חלבונים: 'חלבון ביצה',
  חלבון: 'חלבון ביצה',
  שמרים: 'שמרים',
  קמחים: 'קמח',
  סוכרים: 'סוכר',
  שמנים: 'שמן',
  חמאות: 'חמאה',
  יוגורטים: 'יוגורט',
  דבשים: 'דבש',
  ריוויון: 'רוויון',
  עגבניות: 'עגבנייה',
  עגבניה: 'עגבנייה',
  בצלים: 'בצל לבן',
  בצל: 'בצל לבן',
  גזרים: 'גזר',
  בטטות: 'בטטה',
  קישואים: 'קישוא',
  חצילים: 'חציל',
  אפונים: 'אפונה',
  גמבה: 'פלפל אדום',
  שקדים: 'שקדים',
  צנוברים: 'צנוברים',
  מאש: 'שעועית מש',
  מש: 'שעועית מש',
};

function stripHeDefinitePrefix(tokens) {
  return tokens.map((tok) => {
    if (tok.length > 3 && tok.startsWith('ה') && !HE_PREFIX_ALLOWLIST.has(tok)) {
      return tok.slice(1);
    }
    return tok;
  });
}

function lookupCandidate(str) {
  if (!str) return null;
  if (SYNONYM_INDEX.has(str)) {
    return SYNONYM_INDEX.get(str);
  }
  for (const [pattern, canonical] of EXACT_SYNONYM_RULES) {
    if (pattern.test(str)) {
      return canonical;
    }
  }
  return null;
}

/**
 * Normalizes a Hebrew ingredient name by stripping nikud, punctuation,
 * quantities, units, definite 'ה' prefixes, preparation adjectives,
 * and mapping common synonyms/plurals to canonical STATIC_SUBSTITUTIONS keys.
 */
export function normalizeHebrewIngredientName(raw) {
  if (typeof raw !== 'string') return '';
  let text = raw
    .replace(NIQQUD_REGEX, '')
    .replace(PARENTHETICAL_REGEX, ' ')
    .replace(QUOTES_REGEX, '')
    .replace(QUANTITY_REGEX, ' ')
    .replace(PUNCTUATION_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!text) return '';

  // Strip leading unit tokens if a full ingredient line was passed
  let tokens = text.split(' ').filter(Boolean);
  while (tokens.length > 1 && LEADING_UNITS.has(tokens[0])) {
    tokens.shift();
  }
  text = tokens.join(' ');

  // 1. Direct lookup before stripping prep words (preserves keys like "כוסברה טחונה", "פלפל חריף", "אפונה יבשה")
  const directHit = lookupCandidate(text);
  if (directHit) return directHit;

  // 2. Strip definite 'ה' prefix (e.g., "העדשים האדומות" -> "עדשים אדומות") and re-check
  const noHeTokens = stripHeDefinitePrefix(tokens);
  const noHeText = noHeTokens.join(' ');
  const noHeHit = lookupCandidate(noHeText);
  if (noHeHit) return noHeHit;

  // 3. Strip preparation noise words while preserving at least 1 token
  const filtered = noHeTokens.filter((tok) => !PREP_NOISE_WORDS.has(tok) && !LEADING_UNITS.has(tok));
  const candidateTokens = filtered.length > 0 ? filtered : noHeTokens;
  const candidate = candidateTokens.join(' ');

  const candidateHit = lookupCandidate(candidate);
  if (candidateHit) return candidateHit;

  // 4. Single-word plural/synonym fallback
  if (candidateTokens.length === 1 && SINGLE_WORD_SYNONYMS[candidateTokens[0]]) {
    return SINGLE_WORD_SYNONYMS[candidateTokens[0]];
  }

  return candidate;
}

const FRACTION_TABLE = [
  [0.125, '⅛'],
  [0.25, '¼'],
  [1 / 3, '⅓'],
  [0.375, '⅜'],
  [0.5, '½'],
  [0.625, '⅝'],
  [2 / 3, '⅔'],
  [0.75, '¾'],
  [0.875, '⅞'],
];

/**
 * Formats a numeric quantity into clean unicode fractions or clean integers/1-decimal numbers.
 * Never produces ugly repeating decimals like 0.666667.
 */
export function formatCleanQuantity(num) {
  const n = typeof num === 'string' ? Number(num.replace(',', '.')) : Number(num);
  if (!Number.isFinite(n) || n <= 0) return '';

  const whole = Math.floor(n);
  const frac = n - whole;

  if (frac < 0.035) {
    return whole === 0 ? '0' : String(whole);
  }
  if (frac > 0.965) {
    return String(whole + 1);
  }

  let bestChar = null;
  let bestDiff = Infinity;
  for (const [val, char] of FRACTION_TABLE) {
    const diff = Math.abs(frac - val);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestChar = char;
    }
  }

  if (bestChar && bestDiff <= 0.045) {
    return whole > 0 ? `${whole} ${bestChar}` : bestChar;
  }

  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function formatHebrewUnit(unit, qtyNum) {
  if (!unit) return '';
  const u = unit.trim();
  const isPlural = qtyNum > 1;
  if (u === 'כוס' || u === 'כוסות') return isPlural ? 'כוסות' : 'כוס';
  if (u === 'כף' || u === 'כפות') return isPlural ? 'כפות' : 'כף';
  if (u === 'כפית' || u === 'כפיות') return isPlural ? 'כפיות' : 'כפית';
  if (u === 'יחידה' || u === 'יחידות') return isPlural ? 'יחידות' : 'יחידה';
  return u;
}

/**
 * Computes a clean Hebrew quantity string for a substitute from the scaled base amount & unit.
 * Supports multi-component static specs as well as AI ratioMultiplier specs.
 */
export function computeSubstituteAmount(baseAmount, baseUnit, ratioSpec) {
  if (!ratioSpec) return '';

  const parsedAmount =
    typeof baseAmount === 'number'
      ? baseAmount
      : typeof baseAmount === 'string' && baseAmount.trim() !== ''
      ? Number(baseAmount.replace(',', '.'))
      : NaN;
  const hasAmount = Number.isFinite(parsedAmount) && parsedAmount > 0;
  const cleanUnit = typeof baseUnit === 'string' ? baseUnit.trim() : '';

  const components = Array.isArray(ratioSpec)
    ? ratioSpec
    : Array.isArray(ratioSpec.components)
    ? ratioSpec.components
    : null;

  if (components && components.length > 0) {
    if (!hasAmount) {
      return ratioSpec.fallbackRatioText || ratioSpec.ratio || '';
    }

    const parts = [];
    for (const comp of components) {
      let rawQty = parsedAmount * (comp.multiplier ?? 1);
      let targetUnit = comp.unit || cleanUnit;

      if (comp.unit && cleanUnit && (cleanUnit === 'גרם' || cleanUnit === 'גר') && comp.perGramMultiplier) {
        rawQty = parsedAmount * comp.perGramMultiplier;
        targetUnit = comp.perGramUnit || comp.unit;
      } else if (!cleanUnit && comp.unitlessMultiplier) {
        rawQty = parsedAmount * comp.unitlessMultiplier;
        targetUnit = comp.unitlessUnit || comp.unit || '';
      }

      const qtyStr = formatCleanQuantity(rawQty);
      if (!qtyStr) continue;
      const unitStr = formatHebrewUnit(targetUnit, rawQty);
      const suffix = comp.ingredient ? ` ${comp.ingredient}` : '';
      const noteSuffix = comp.unitNote ? ` ${comp.unitNote}` : '';
      parts.push(`${qtyStr}${unitStr ? ' ' + unitStr : ''}${suffix}${noteSuffix}`.trim());
    }

    if (parts.length > 0) {
      return parts.join(' + ');
    }
    return ratioSpec.fallbackRatioText || ratioSpec.ratio || '';
  }

  if (hasAmount && typeof ratioSpec.ratioMultiplier === 'number' && Number.isFinite(ratioSpec.ratioMultiplier) && ratioSpec.ratioMultiplier > 0) {
    const rawQty = parsedAmount * ratioSpec.ratioMultiplier;
    const qtyStr = formatCleanQuantity(rawQty);
    const targetUnit = formatHebrewUnit(ratioSpec.unitHint || cleanUnit, rawQty);
    const subName = ratioSpec.name || ratioSpec.substitute || '';
    if (qtyStr) {
      return `${qtyStr}${targetUnit ? ' ' + targetUnit : ''}${subName ? ' ' + subName : ''}`.trim();
    }
  }

  return ratioSpec.ratio || ratioSpec.fallbackRatioText || '';
}

function formatStaticItems(items, amount, unit, extra = {}) {
  return items.map((item) => {
    const tags = Array.isArray(item.tags) ? item.tags : [];
    return {
      name: item.name,
      components: item.components,
      fallbackRatioText: item.fallbackRatioText,
      computedAmount: computeSubstituteAmount(amount, unit, item),
      tags,
      tagLabels: tags.map((t) => SUBSTITUTION_TAG_LABELS[t] || t),
      note: item.note || '',
      kosherCategory: item.kosherCategory || 'parve',
      isStatic: true,
      ...extra,
    };
  });
}

/**
 * Looks up static substitutes for a given ingredient, computing exact scaled quantities.
 */
export function getStaticSubstitutes({ ingredientName, amount, unit, displayText } = {}) {
  const normalizedKey = normalizeHebrewIngredientName(ingredientName || displayText || '');
  const entry = normalizedKey ? STATIC_SUBSTITUTIONS[normalizedKey] : null;
  const list = entry && Array.isArray(entry.substitutes) ? entry.substitutes : null;

  if (!list || list.length === 0) {
    return {
      matched: false,
      normalizedKey,
      category: null,
      substitutes: [],
    };
  }

  return {
    matched: true,
    normalizedKey,
    category: entry.category || null,
    substitutes: formatStaticItems(list.slice(0, 4), amount, unit),
  };
}

/**
 * Returns up to 3 category-level fallback suggestions when an ingredient
 * is not directly matched in STATIC_SUBSTITUTIONS and AI lookup fails.
 */
export function getCategoryFallbackSubstitutes({ ingredientName, amount, unit } = {}) {
  const normalized = normalizeHebrewIngredientName(ingredientName || '');
  const rawCleaned = basicClean(ingredientName || '');
  const searchStr = `${normalized} ${rawCleaned}`.trim();

  if (!searchStr) {
    return { matched: false, category: null, categoryLabel: null, substitutes: [] };
  }

  const tokens = searchStr.split(' ').filter(Boolean);

  for (const [category, catData] of Object.entries(CATEGORY_FALLBACKS)) {
    const keywords = Array.isArray(catData.keywords) ? catData.keywords : [];
    const hit = keywords.some((kw) => {
      const cleanKw = basicClean(kw);
      return tokens.includes(cleanKw) || searchStr.includes(cleanKw);
    });

    if (hit && Array.isArray(catData.substitutes) && catData.substitutes.length > 0) {
      return {
        matched: true,
        category,
        categoryLabel: catData.label,
        substitutes: formatStaticItems(catData.substitutes.slice(0, 3), amount, unit, {
          isStatic: false,
          isCategoryFallback: true,
        }),
      };
    }
  }

  return { matched: false, category: null, categoryLabel: null, substitutes: [] };
}

const MEAT_KEYWORDS_REGEX =
  /(?:בשר|עוף|חזה\s*עוף|בקר|הודו|שניצל|כבד|כבש|אנטריקוט|טחון|פרגית|פרגיות|קבב|אסאדו|סטייק|צלעות|נקניק|שוקיים|כרעיים)/i;
const DAIRY_KEYWORDS_REGEX =
  /(?:חלב(?!\s*(?:קוקוס|שקדים|סויה|שיבולת\s*שועל|אורז|קשיו))|חמאה(?!\s*(?:בוטנים|שקדים|קשיו|קוקוס))|חמאת(?!\s*(?:בוטנים|שקדים|קשיו|קוקוס))|שמנת(?!\s*(?:צמחית|קוקוס))|גבינ[הת]|יוגורט(?!\s*(?:סויה|קוקוס|טבעוני))|קוטג|מוצרלה|פרמזן|ריקוטה|רוויון|מסקרפונה|לבנה)/i;

/**
 * Inspects recipe title + ingredients to infer kosher category:
 * 'meat' | 'dairy' | 'parve' | 'unknown'
 */
export function detectRecipeKosherType(recipe) {
  if (!recipe || typeof recipe !== 'object') return 'unknown';

  const parts = [];
  if (typeof recipe.title === 'string') parts.push(recipe.title);
  const ings = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
  for (const ing of ings) {
    if (typeof ing === 'string') {
      parts.push(ing);
    } else if (ing && typeof ing === 'object') {
      if (ing.name) parts.push(ing.name);
      if (ing.displayText) parts.push(ing.displayText);
      if (ing.originalText) parts.push(ing.originalText);
    }
  }

  const combined = parts.join(' ').trim();
  if (!combined) return 'unknown';

  const hasMeat = MEAT_KEYWORDS_REGEX.test(combined);
  const hasDairy = DAIRY_KEYWORDS_REGEX.test(combined);

  if (hasMeat) return 'meat';
  if (hasDairy) return 'dairy';
  return ings.length > 0 ? 'parve' : 'unknown';
}

/**
 * Returns a clear Hebrew warning string when a substitute conflicts with the recipe's kosher type,
 * or null when there is no conflict.
 */
export function getKosherWarning(recipeKosher, subKosher) {
  if (recipeKosher === 'meat' && subKosher === 'dairy') {
    return 'שים לב: המתכון בשרי והתחליף חלבי (לא כשר יחד)';
  }
  if (recipeKosher === 'dairy' && subKosher === 'meat') {
    return 'שים לב: המתכון חלבי והתחליף בשרי (לא כשר יחד)';
  }
  return null;
}

function readAiCacheMap() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(AI_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAiCacheMap(cacheMap) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(AI_CACHE_STORAGE_KEY, JSON.stringify(cacheMap));
  } catch {
    // Ignore quota/storage errors
  }
}

function getCachedAiEntry(normalizedKey) {
  if (!normalizedKey) return null;
  const map = readAiCacheMap();
  const entry = map[normalizedKey];
  if (!entry || !Array.isArray(entry.substitutes)) return null;
  if (entry.cachedAt && Date.now() - entry.cachedAt > AI_CACHE_TTL_MS) {
    delete map[normalizedKey];
    writeAiCacheMap(map);
    return null;
  }
  return entry.substitutes;
}

function setCachedAiEntry(normalizedKey, substitutes) {
  if (!normalizedKey || !Array.isArray(substitutes) || substitutes.length === 0) return;
  const map = readAiCacheMap();
  const keys = Object.keys(map);
  if (keys.length >= AI_CACHE_MAX_ENTRIES && !map[normalizedKey]) {
    let oldestKey = keys[0];
    let oldestTs = map[oldestKey]?.cachedAt || 0;
    for (const k of keys) {
      const ts = map[k]?.cachedAt || 0;
      if (ts < oldestTs) {
        oldestTs = ts;
        oldestKey = k;
      }
    }
    delete map[oldestKey];
  }
  map[normalizedKey] = {
    substitutes,
    cachedAt: Date.now(),
  };
  writeAiCacheMap(map);
}

function formatAiSubstitutes(rawSubstitutes, amount, unit) {
  return (rawSubstitutes || []).slice(0, 3).map((item) => {
    const tags = Array.isArray(item.tags) ? item.tags : [];
    return {
      name: item.substitute || item.name || '',
      ratio: item.ratio || '',
      ratioMultiplier: item.ratioMultiplier,
      unitHint: item.unitHint,
      computedAmount: computeSubstituteAmount(amount, unit, item),
      tags,
      tagLabels: tags.map((t) => SUBSTITUTION_TAG_LABELS[t] || t),
      note: item.note || '',
      kosherCategory: item.kosherCategory || 'unsure',
      isStatic: false,
    };
  });
}

function mapAiErrorToHebrew(errorCode, retryAfter) {
  if (errorCode === 'AI_RATE_LIMITED') {
    if (typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter > 0) {
      return `יותר מדי בקשות, נסו שוב בעוד ${Math.ceil(retryAfter)} שניות`;
    }
    return 'יותר מדי בקשות, נסו שוב בעוד מספר שניות';
  }
  if (errorCode === 'AI_TIMEOUT') {
    return 'ה-AI לקח יותר מדי זמן, נסו שוב';
  }
  if (errorCode === 'OFFLINE') {
    return 'אין חיבור לאינטרנט';
  }
  return 'שירות ה-AI אינו זמין כרגע';
}

/**
 * Fetches AI-generated ingredient substitutes via backend fallback,
 * using localStorage ('myrecipes_sub_ai_cache_v1') keyed by normalized ingredient name.
 * Failures are never cached and return structured { ok: false, errorCode, retryAfter, errorHebrew }.
 */
export async function fetchAiSubstitutes({
  ingredientName,
  amount,
  unit,
  recipeTitle,
  recipeKosher,
  activeFilter,
  apiBase = '',
} = {}) {
  const rawName = typeof ingredientName === 'string' ? ingredientName.trim() : '';
  const normalizedKey = normalizeHebrewIngredientName(rawName) || rawName.toLowerCase();

  if (!rawName) {
    return {
      ok: false,
      errorCode: 'INVALID_INPUT',
      errorHebrew: 'לא צוין שם מצרך לחיפוש תחליפים.',
    };
  }

  const cachedRaw = getCachedAiEntry(normalizedKey);
  if (cachedRaw) {
    return {
      ok: true,
      cached: true,
      normalizedKey,
      substitutes: formatAiSubstitutes(cachedRaw, amount, unit),
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      ok: false,
      errorCode: 'OFFLINE',
      errorHebrew: mapAiErrorToHebrew('OFFLINE'),
    };
  }

  const baseUrl = typeof apiBase === 'string' ? apiBase.replace(/\/+$/, '') : '';
  const endpoint = `${baseUrl}/api/v1/recipes/ingredient-substitutes`;

  try {
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(AI_FETCH_TIMEOUT_MS)
        : undefined;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ingredientName: rawName,
        recipeTitle: typeof recipeTitle === 'string' && recipeTitle.trim() ? recipeTitle.trim() : undefined,
        kosherConstraint:
          recipeKosher && recipeKosher !== 'unknown' ? recipeKosher : undefined,
        activeFilter:
          typeof activeFilter === 'string' && activeFilter.trim() && activeFilter.trim() !== 'all'
            ? activeFilter.trim()
            : undefined,
      }),
      signal,
    });

    if (!res.ok) {
      let errBody = null;
      try {
        errBody = await res.json();
      } catch {
        errBody = null;
      }

      const rawCode = errBody?.code || errBody?.error;
      const errorCode =
        typeof rawCode === 'string' && rawCode
          ? rawCode
          : res.status === 429
          ? 'AI_RATE_LIMITED'
          : res.status === 504
          ? 'AI_TIMEOUT'
          : 'AI_UPSTREAM_ERROR';

      const retryAfter =
        typeof errBody?.retryAfter === 'number' && Number.isFinite(errBody.retryAfter) && errBody.retryAfter > 0
          ? Math.ceil(errBody.retryAfter)
          : undefined;

      return {
        ok: false,
        errorCode,
        retryAfter,
        errorHebrew: mapAiErrorToHebrew(errorCode, retryAfter),
      };
    }

    const data = await res.json();
    const rawList = Array.isArray(data?.substitutes) ? data.substitutes : [];
    if (rawList.length === 0) {
      return {
        ok: false,
        errorCode: 'AI_BAD_RESPONSE',
        errorHebrew: mapAiErrorToHebrew('AI_BAD_RESPONSE'),
      };
    }

    // Only cache successful non-empty AI responses
    setCachedAiEntry(normalizedKey, rawList);

    return {
      ok: true,
      cached: Boolean(data?.cached),
      normalizedKey,
      substitutes: formatAiSubstitutes(rawList, amount, unit),
    };
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      return {
        ok: false,
        errorCode: 'AI_TIMEOUT',
        errorHebrew: mapAiErrorToHebrew('AI_TIMEOUT'),
      };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return {
        ok: false,
        errorCode: 'OFFLINE',
        errorHebrew: mapAiErrorToHebrew('OFFLINE'),
      };
    }
    return {
      ok: false,
      errorCode: 'AI_UPSTREAM_ERROR',
      errorHebrew: mapAiErrorToHebrew('AI_UPSTREAM_ERROR'),
    };
  }
}
