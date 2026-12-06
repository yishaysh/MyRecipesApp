/**
 * Cooking Ingredients Merge Engine
 * Pure, zero-dependency ESM module for merging ingredients across multiple
 * cooking-tray recipes with Hebrew normalization, unit-family conversion,
 * clean fraction formatting, source provenance, and check-off aggregation.
 */

const NIQQUD_REGEX = /[\u0591-\u05C7]/g;
const PARENTHETICAL_REGEX = /\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g;
const QUOTES_REGEX = /["'״׳`]/g;
const PUNCTUATION_REGEX = /[,.;:!?/\\\-–—_*+~|•·()[\]{}]/g;
const QUANTITY_REGEX = /(?:\d+(?:[.,/]\d+)?|[½¼¾⅓⅔⅛⅜⅝⅞])/g;

const UNICODE_FRACTIONS = {
  '½': 0.5,
  '¼': 0.25,
  '¾': 0.75,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅛': 0.125,
  '⅜': 0.375,
  '⅝': 0.625,
  '⅞': 0.875,
};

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

const LEADING_UNITS = new Set([
  'כוס', 'כוסות', 'כף', 'כפות', 'כפית', 'כפיות',
  'גרם', 'גר', 'ג', 'קג', 'קילו', 'קילוגרם', 'מל', 'ליטר', 'ליטרים', 'ל',
  'יחידה', 'יחידות', 'יח', 'חבילה', 'חבילות', 'חב', 'קורט', 'חופן',
  'פרוסה', 'פרוסות', 'קופסה', 'קופסא', 'קופסאות', 'מיכל', 'מיכלים',
  'גביע', 'גביעים', 'שקית', 'שקיות', 'בקבוק', 'כמות', 'של',
  'שן', 'שיניים', 'שיני', 'ענף', 'ענפים', 'צרור', 'צרורות',
  'g', 'gr', 'gram', 'grams', 'kg', 'ml', 'l', 'liter', 'liters',
  'tbsp', 'tsp', 'cup', 'cups',
]);

const PREP_NOISE_WORDS = new Set([
  'רכה', 'רך', 'מומסת', 'מומס', 'מלוחה', 'מלוח', 'מתוקה', 'קרה', 'קר',
  'חם', 'חמה', 'פושר', 'פושרת', 'טרי', 'טרייה', 'טריות', 'טריים', 'סחוט', 'סחוטה',
  'מגורד', 'מגורדת', 'מגורר', 'מגוררת', 'קצוץ', 'קצוצה', 'קצוצים', 'קצוצות',
  'גדול', 'גדולה', 'גדולות', 'גדולים', 'קטן', 'קטנה', 'קטנות', 'קטנים',
  'בינוני', 'בינונית', 'בינוניים', 'בינוניות', 'בטמפרטורת', 'החדר', 'חדר',
  'ללא', 'כתית', 'מעולה', 'דק', 'דקה', 'דקים', 'פרוס', 'פרוסה', 'פרוסים',
  'כתוש', 'כתושה', 'טחון', 'טחונה', 'שלם', 'שלמה', 'שלמים', 'מגורען',
  'טבעי', 'טבעית', 'גולמית', 'גולמי', 'יבש', 'יבשה', 'יבשים', 'מוקצפת',
  'להקצפה', 'לבישול', 'לאפייה', 'לאפיה', 'לטיגון', 'קלוף', 'קלופה', 'קלופים',
  'חתוך', 'חתוכה', 'חתוכים', 'חתוכות', 'מבושל', 'מבושלת', 'מבושלים',
]);

// Ordered multi-word / synonym mappings aligned with ingredient-substitutions.js
const EXACT_SYNONYM_RULES = [
  [/^(?:חמאה|חמאת)\b.*(?:רכה|מלוחה|מומסת|ללא מלח|רגילה)?$/, 'חמאה'],
  [/^שמנת\s+(?:מתוקה\s+)?להקצפה$/, 'שמנת מתוקה'],
  [/^שמנת\s+(?:מתוקה\s+)?לבישול$/, 'שמנת מתוקה'],
  [/^שמנת\s+מתוקה.*$/, 'שמנת מתוקה'],
  [/^שמנת\s+חמוצה.*$/, 'שמנת חמוצה'],
  [/^(?:גבינת\s+שמנת|שמנת\s+גבינה|גבינה\s+שמנה|פילדלפיה|נפוליאון).*$/, 'גבינת שמנת'],
  [/^(?:רוויון|ריוויון|באטרמילק).*$/, 'רוויון'],
  [/^(?:סוכר\s+חום|סוכר\s+דמררה|דמררה).*$/, 'סוכר חום'],
  [/^(?:סוכר\s+לבן|סוכר\s+דק|סוכר\s+מגורען|סוכר\s+קנים)$/, 'סוכר'],
  [/^(?:קמח\s+לבן|קמח\s+חיטה|קמח\s+רב\s+תכליתי|קמח\s+תופח|קמח\s+רגיל|קמח\s+כוסמין\s+לבן)$/, 'קמח'],
  [/^אבקת\s+אפי[יה]ה?$/, 'אבקת אפייה'],
  [/^(?:אבקת\s+)?סודה\s+לשתי[יה]ה?$/, 'סודה לשתייה'],
  [/^(?:שמרים\s+יבשים|שמרים\s+טריים|שמרים\s+אינסטנט|שמרית)$/, 'שמרים'],
  [/^שמן\s+זית.*$/, 'שמן זית'],
  [/^שמן\s+(?:קנולה|חמניות|תירס|צמחי|סויה|זרעי\s+ענבים)$/, 'שמן'],
  [/^(?:פירורי\s+לחם|פרורי\s+לחם|פנקו).*$/, 'פירורי לחם'],
  [/^(?:מיץ\s+לימון|מיץ\s+מלימון).*$/, 'מיץ לימון'],
  [/^חומץ.*$/, 'חומץ'],
  [/^יין\s+לבן.*$/, 'יין לבן'],
  [/^יין\s+אדום.*$/, 'יין אדום'],
  [/^טחינה.*$/, 'טחינה'],
  [/^(?:יוגורט|יוגורטים|אשל|גיל|לבן).*$/, 'יוגורט'],
  [/^(?:קורנפלור|עמילן\s+תירס)$/, 'קורנפלור'],
  [/^דבש.*$/, 'דבש'],
  [/^(?:ביצה|ביצים|ביצת|חלמון|חלבון\s+ביצה).*$/, 'ביצה'],
  [/^חלב\s+(?:פרה|רגיל|טרי|3%|1%|דל\s+שומן)$/, 'חלב'],
  [/^(?:תפוח\s+אדמה|תפוחי\s+אדמה|תפוד|תפודים)$/, 'תפוח אדמה'],
  [/^(?:עגבני[יה]ה?|עגבניות)(?:\s+שרי)?$/, (m) => (m.includes('שרי') ? 'עגבניות שרי' : 'עגבנייה')],
];

const SINGLE_WORD_SYNONYMS = {
  ביצים: 'ביצה',
  ביצת: 'ביצה',
  חלמונים: 'ביצה',
  חלבונים: 'ביצה',
  שמרים: 'שמרים',
  קמחים: 'קמח',
  סוכרים: 'סוכר',
  שמנים: 'שמן',
  חמאות: 'חמאה',
  יוגורטים: 'יוגורט',
  דבשים: 'דבש',
  פרורי: 'פירורי',
  ריוויון: 'רוויון',
  עגבניות: 'עגבנייה',
  עגבניה: 'עגבנייה',
  עגבנייה: 'עגבנייה',
  מלפפונים: 'מלפפון',
  בצלים: 'בצל',
  גזרים: 'גזר',
  קישואים: 'קישוא',
  חצילים: 'חציל',
  בטטות: 'בטטה',
  לימונים: 'לימון',
  תפוזים: 'תפוז',
  תפוחים: 'תפוח',
  בננות: 'בננה',
  תותים: 'תות',
  זיתים: 'זיתים',
  זית: 'זיתים',
  עדשה: 'עדשים',
  עדשים: 'עדשים',
  פטריה: 'פטריות',
  פטרייה: 'פטריות',
  פטריות: 'פטריות',
  פלפלים: 'פלפל',
  תבלינים: 'תבלינים',
  אגוזים: 'אגוזים',
  שקדים: 'שקדים',
  צימוקים: 'צימוקים',
};

const LIQUID_INGREDIENT_REGEX =
  /(?:^|\s)(?:מים|חלב|שמנת|שמן|יין|חומץ|מיץ|רוטב|סויה|ציר|מרק|דבש|סירופ|מייפל|טחינה|רוויון|יוגורט|קפה|אספרסו|בירה|מי\s+ורדים|מי\s+זהר|תמצית\s+וניל)(?:\s|$)/i;

const TO_TASTE_REGEX = /(?:לפי\s+הטעם|לפי\s+הצורך|קורט|מעט)/i;

/**
 * Default Hebrew ingredient normalizer matching ingredient-substitutions.js
 * plus common produce singular/plural normalization.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeIngredientNameDefault(raw) {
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

  const tokens = text.split(' ').filter(Boolean);
  while (tokens.length > 1 && LEADING_UNITS.has(tokens[0])) {
    tokens.shift();
  }
  text = tokens.join(' ');

  for (const [pattern, canonical] of EXACT_SYNONYM_RULES) {
    if (pattern.test(text)) {
      return typeof canonical === 'function' ? canonical(text) : canonical;
    }
  }

  const filtered = tokens.filter((tok) => !PREP_NOISE_WORDS.has(tok) && !LEADING_UNITS.has(tok));
  const candidateTokens = filtered.length > 0 ? filtered : tokens;
  const candidate = candidateTokens.join(' ');

  for (const [pattern, canonical] of EXACT_SYNONYM_RULES) {
    if (pattern.test(candidate)) {
      return typeof canonical === 'function' ? canonical(candidate) : canonical;
    }
  }

  if (candidateTokens.length === 1 && SINGLE_WORD_SYNONYMS[candidateTokens[0]]) {
    return SINGLE_WORD_SYNONYMS[candidateTokens[0]];
  }

  return candidate;
}

/**
 * Formats a numeric quantity into clean unicode fractions or clean integers/1-decimal numbers.
 * Never produces repeating decimals like 0.666667.
 * @param {number|string} num
 * @returns {string}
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

function formatMetricDecimal(num) {
  if (!Number.isFinite(num) || num <= 0) return '';
  const rounded = Math.round(num * 100) / 100;
  return String(rounded);
}

/**
 * Parses a single numeric/fraction token (e.g., "1.5", "1/2", "½", "1½", "1 1/2") into a number.
 * @param {string} str
 * @returns {number|null}
 */
function parseScalarNumber(str) {
  if (typeof str === 'number') {
    return Number.isFinite(str) && str > 0 ? str : null;
  }
  if (typeof str !== 'string') return null;
  const s = str.trim().replace(',', '.');
  if (!s) return null;

  if (UNICODE_FRACTIONS[s] !== undefined) {
    return UNICODE_FRACTIONS[s];
  }

  // Mixed unicode fraction like "1½" or "1 ½"
  const mixedUnicode = s.match(/^(\d+(?:\.\d+)?)\s*([½¼¾⅓⅔⅛⅜⅝⅞])$/);
  if (mixedUnicode) {
    const whole = Number(mixedUnicode[1]);
    const frac = UNICODE_FRACTIONS[mixedUnicode[2]];
    if (Number.isFinite(whole) && frac) return whole + frac;
  }

  // Mixed slash fraction like "1 1/2"
  const mixedSlash = s.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)$/);
  if (mixedSlash) {
    const whole = Number(mixedSlash[1]);
    const num = Number(mixedSlash[2]);
    const den = Number(mixedSlash[3]);
    if (Number.isFinite(whole) && Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return whole + num / den;
    }
  }

  // Simple slash fraction like "1/2"
  const simpleSlash = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (simpleSlash) {
    const num = Number(simpleSlash[1]);
    const den = Number(simpleSlash[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return num / den;
    }
  }

  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Parses an amount value or string (supporting ranges like "2-3" and fractions) into { min, max }.
 * @param {number|string|null|undefined} rawAmount
 * @returns {{ min: number, max: number } | null}
 */
function parseAmountRange(rawAmount) {
  if (typeof rawAmount === 'number') {
    return Number.isFinite(rawAmount) && rawAmount > 0 ? { min: rawAmount, max: rawAmount } : null;
  }
  if (typeof rawAmount !== 'string') return null;
  const trimmed = rawAmount.trim();
  if (!trimmed) return null;

  // Range like "2-3", "2–3", "1.5 - 2"
  const rangeMatch = trimmed.match(/^(.+?)\s*[-–—]\s*(.+)$/);
  if (rangeMatch) {
    const a = parseScalarNumber(rangeMatch[1]);
    const b = parseScalarNumber(rangeMatch[2]);
    if (a !== null && b !== null) {
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }

  const single = parseScalarNumber(trimmed);
  return single !== null ? { min: single, max: single } : null;
}

/**
 * Parses a raw string ingredient line (e.g. "200 גרם עדשים", "2-3 עגבניות", "מלח לפי הטעם")
 * into { name, range, unit, toTaste }.
 */
function parseStringIngredient(rawStr) {
  const original = String(rawStr || '').trim();
  if (!original) {
    return { name: '', range: null, unit: '', toTaste: false };
  }

  let working = original;
  let toTaste = false;
  if (TO_TASTE_REGEX.test(working)) {
    const stripped = working.replace(/\s*(?:לפי\s+הטעם|לפי\s+הצורך)\s*/gi, ' ').trim();
    if (/^(?:קורט|מעט)\b/.test(working) && stripped === working) {
      // e.g. "קורט מלח" -> unit: 'קורט', name: 'מלח', toTaste: true
      const rest = working.replace(/^(?:קורט|מעט)\s+/, '').trim();
      return {
        name: rest || working,
        range: null,
        unit: working.startsWith('קורט') ? 'קורט' : 'מעט',
        toTaste: true,
      };
    }
    toTaste = true;
    working = stripped || working;
  }

  // Extract leading quantity (range, mixed fraction, slash fraction, unicode fraction, decimal)
  const qtyPattern =
    /^(?:(\d+(?:[.,]\d+)?\s*[-–—]\s*\d+(?:[.,]\d+)?)|(\d+\s+\d+\s*\/\s*\d+)|(\d+(?:[.,]\d+)?\s*[½¼¾⅓⅔⅛⅜⅝⅞])|(\d+(?:[.,]\d+)?\s*\/\s*\d+(?:[.,]\d+)?)|([½¼¾⅓⅔⅛⅜⅝⅞])|(\d+(?:[.,]\d+)?))(?:\s+|$)/;
  const qtyMatch = working.match(qtyPattern);

  let range = null;
  if (qtyMatch) {
    range = parseAmountRange(qtyMatch[0].trim());
    working = working.slice(qtyMatch[0].length).trim();
  }

  // Extract optional leading unit token
  let unit = '';
  const unitTokens = working.split(/\s+/).filter(Boolean);
  if (unitTokens.length > 1) {
    const firstClean = unitTokens[0].replace(/["'״׳,.]/g, '').toLowerCase();
    if (LEADING_UNITS.has(firstClean) || /^(?:גרם|גר|ג|קג|מל|ל|יח|כוס|כוסות|כף|כפות|כפית|כפיות|g|kg|ml|l)$/i.test(firstClean)) {
      unit = unitTokens[0];
      working = unitTokens.slice(1).join(' ').trim();
    }
  }

  return {
    name: working || original,
    range,
    unit,
    toTaste: toTaste && range === null,
  };
}

/**
 * Classifies a unit into a unit family and conversion factor.
 */
function resolveUnitSpec(rawUnit, normalizedName, rawName) {
  const uRaw = typeof rawUnit === 'string' ? rawUnit.trim() : '';
  const uClean = uRaw.replace(/["'״׳,.]/g, '').toLowerCase();

  // Weight family -> base 'גרם'
  if (uClean === 'גרם' || uClean === 'גר' || uClean === 'ג' || uClean === 'g' || uClean === 'gr' || uClean === 'gram' || uClean === 'grams') {
    return { family: 'weight', factor: 1, canonicalUnit: 'גרם' };
  }
  if (uClean === 'קג' || uClean === 'קילו' || uClean === 'קילוגרם' || uClean === 'kg' || uClean === 'kilogram' || uClean === 'kilograms') {
    return { family: 'weight', factor: 1000, canonicalUnit: 'גרם' };
  }

  // Volume family -> base 'מ"ל'
  if (uClean === 'מל' || uClean === 'ml' || uClean === 'milliliter' || uClean === 'milliliters') {
    return { family: 'volume', factor: 1, canonicalUnit: 'מ"ל' };
  }
  if (uClean === 'ליטר' || uClean === 'ליטרים' || uClean === 'ל' || uClean === 'l' || uClean === 'liter' || uClean === 'liters') {
    return { family: 'volume', factor: 1000, canonicalUnit: 'מ"ל' };
  }

  const isLiquid = LIQUID_INGREDIENT_REGEX.test(normalizedName || '') || LIQUID_INGREDIENT_REGEX.test(rawName || '');
  if (isLiquid) {
    if (uClean === 'כפית' || uClean === 'כפיות' || uClean === 'tsp') {
      return { family: 'volume', factor: 5, canonicalUnit: 'מ"ל' };
    }
    if (uClean === 'כף' || uClean === 'כפות' || uClean === 'tbsp') {
      return { family: 'volume', factor: 15, canonicalUnit: 'מ"ל' };
    }
    if (uClean === 'כוס' || uClean === 'כוסות' || uClean === 'cup' || uClean === 'cups') {
      return { family: 'volume', factor: 240, canonicalUnit: 'מ"ל' };
    }
  }

  // Count / unitless
  if (uClean === 'יח' || uClean === 'יחידה' || uClean === 'יחידות') {
    return { family: 'count', factor: 1, canonicalUnit: "יח'" };
  }
  if (!uClean) {
    return { family: 'count', factor: 1, canonicalUnit: '' };
  }

  // Discrete named units
  if (uClean === 'כוס' || uClean === 'כוסות' || uClean === 'cup' || uClean === 'cups') {
    return { family: 'unit:כוס', factor: 1, canonicalUnit: 'כוס' };
  }
  if (uClean === 'כף' || uClean === 'כפות' || uClean === 'tbsp') {
    return { family: 'unit:כף', factor: 1, canonicalUnit: 'כף' };
  }
  if (uClean === 'כפית' || uClean === 'כפיות' || uClean === 'tsp') {
    return { family: 'unit:כפית', factor: 1, canonicalUnit: 'כפית' };
  }
  if (uClean === 'שן' || uClean === 'שיניים' || uClean === 'שיני') {
    return { family: 'unit:שן', factor: 1, canonicalUnit: 'שן' };
  }
  if (uClean === 'פרוסה' || uClean === 'פרוסות') {
    return { family: 'unit:פרוסה', factor: 1, canonicalUnit: 'פרוסה' };
  }
  if (uClean === 'חבילה' || uClean === 'חבילות' || uClean === 'חב') {
    return { family: 'unit:חבילה', factor: 1, canonicalUnit: 'חבילה' };
  }
  if (uClean === 'קופסה' || uClean === 'קופסא' || uClean === 'קופסאות') {
    return { family: 'unit:קופסה', factor: 1, canonicalUnit: 'קופסה' };
  }
  if (uClean === 'גביע' || uClean === 'גביעים') {
    return { family: 'unit:גביע', factor: 1, canonicalUnit: 'גביע' };
  }
  if (uClean === 'שקית' || uClean === 'שקיות') {
    return { family: 'unit:שקית', factor: 1, canonicalUnit: 'שקית' };
  }

  return { family: `unit:${uClean}`, factor: 1, canonicalUnit: uRaw };
}

function formatPluralUnit(canonicalUnit, maxQty) {
  if (!canonicalUnit) return '';
  const plural = maxQty > 1;
  switch (canonicalUnit) {
    case 'כוס': return plural ? 'כוסות' : 'כוס';
    case 'כף': return plural ? 'כפות' : 'כף';
    case 'כפית': return plural ? 'כפיות' : 'כפית';
    case 'שן': return plural ? 'שיניים' : 'שן';
    case 'פרוסה': return plural ? 'פרוסות' : 'פרוסה';
    case 'חבילה': return plural ? 'חבילות' : 'חבילה';
    case 'קופסה': return plural ? 'קופסאות' : 'קופסה';
    case 'גביע': return plural ? 'גביעים' : 'גביע';
    case 'שקית': return plural ? 'שקיות' : 'שקית';
    default: return canonicalUnit;
  }
}

function formatRangeValue(min, max, useMetricDecimal = false) {
  const fmt = useMetricDecimal ? formatMetricDecimal : formatCleanQuantity;
  const minStr = fmt(min);
  const maxStr = fmt(max);
  if (!minStr) return '';
  if (Math.abs(max - min) < 0.001 || minStr === maxStr) {
    return minStr;
  }
  return `${minStr}-${maxStr}`;
}

/**
 * Formats a merged quantity bucket (weight, volume, count, or discrete unit) into display text.
 */
function formatBucket(bucket) {
  if (bucket.family === 'weight') {
    if (bucket.max >= 1000) {
      const qtyStr = formatRangeValue(bucket.min / 1000, bucket.max / 1000, true);
      return { amount: bucket.min / 1000, max: bucket.max / 1000, unit: 'ק"ג', text: `${qtyStr} ק"ג` };
    }
    const qtyStr = formatRangeValue(bucket.min, bucket.max, false);
    return { amount: bucket.min, max: bucket.max, unit: 'גרם', text: `${qtyStr} גרם` };
  }

  if (bucket.family === 'volume') {
    if (bucket.max >= 1000) {
      const qtyStr = formatRangeValue(bucket.min / 1000, bucket.max / 1000, true);
      return { amount: bucket.min / 1000, max: bucket.max / 1000, unit: 'ליטר', text: `${qtyStr} ליטר` };
    }
    const qtyStr = formatRangeValue(bucket.min, bucket.max, false);
    return { amount: bucket.min, max: bucket.max, unit: 'מ"ל', text: `${qtyStr} מ"ל` };
  }

  const qtyStr = formatRangeValue(bucket.min, bucket.max, false);
  if (bucket.family === 'count') {
    const unitLabel = bucket.hasExplicitCountUnit ? "יח'" : '';
    return {
      amount: bucket.min,
      max: bucket.max,
      unit: unitLabel,
      text: unitLabel ? `${qtyStr} ${unitLabel}` : qtyStr,
    };
  }

  const unitLabel = formatPluralUnit(bucket.canonicalUnit, bucket.max);
  return {
    amount: bucket.min,
    max: bucket.max,
    unit: unitLabel,
    text: unitLabel ? `${qtyStr} ${unitLabel}` : qtyStr,
  };
}

/**
 * Extracts a normalized ingredient entry from a recipe ingredient (string or object),
 * applying any active tray substitution and serving multiplier.
 */
function extractIngredientEntry(rawIng, baseServings, multiplier, activeSub, normalizeWebIngFn) {
  if (activeSub && typeof activeSub === 'object') {
    const subQtyText = typeof activeSub.substituteQtyText === 'string' ? activeSub.substituteQtyText.trim() : '';
    const subName = typeof activeSub.substituteName === 'string' ? activeSub.substituteName.trim() : '';
    const parsedSub = parseStringIngredient(subQtyText ? `${subQtyText} ${subName}` : subName);
    const displayText = subQtyText
      ? (subQtyText.includes(subName) ? subQtyText : `${subQtyText} ${subName}`.trim())
      : subName;
    return {
      rawName: parsedSub.name || subName,
      range: parsedSub.range,
      unit: parsedSub.unit,
      toTaste: parsedSub.toTaste,
      displayText,
      substituted: true,
    };
  }

  if (typeof rawIng === 'string') {
    const parsed = parseStringIngredient(rawIng);
    const scaledRange = parsed.range
      ? { min: parsed.range.min * multiplier, max: parsed.range.max * multiplier }
      : null;
    const qtyStr = scaledRange ? formatRangeValue(scaledRange.min, scaledRange.max, false) : '';
    const displayText = scaledRange
      ? [qtyStr, parsed.unit, parsed.name].filter(Boolean).join(' ')
      : rawIng.trim();
    return {
      rawName: parsed.name,
      range: scaledRange,
      unit: parsed.unit,
      toTaste: parsed.toTaste,
      displayText,
      substituted: false,
    };
  }

  if (rawIng && typeof rawIng === 'object') {
    const normalized = typeof normalizeWebIngFn === 'function'
      ? normalizeWebIngFn(rawIng, baseServings)
      : rawIng;

    let rawName = typeof normalized.name === 'string' ? normalized.name.trim() : '';
    let range = parseAmountRange(normalized.amount);
    let unit = typeof normalized.unit === 'string' ? normalized.unit.trim() : '';
    let toTaste = Boolean(normalized.qtyMode === 'to_taste' || TO_TASTE_REGEX.test(unit) || (range === null && TO_TASTE_REGEX.test(rawName)));

    // Handle object ingredients whose quantity/unit was embedded in `name`
    if (range === null && !unit && rawName) {
      const parsedFromName = parseStringIngredient(rawName);
      if (parsedFromName.range !== null || parsedFromName.toTaste) {
        rawName = parsedFromName.name;
        range = parsedFromName.range;
        unit = parsedFromName.unit;
        toTaste = parsedFromName.toTaste;
      }
    }

    const scaledRange = range
      ? { min: range.min * multiplier, max: range.max * multiplier }
      : null;
    const qtyStr = scaledRange ? formatRangeValue(scaledRange.min, scaledRange.max, false) : '';
    const displayText = scaledRange
      ? [qtyStr, unit, rawName].filter(Boolean).join(' ')
      : [unit || (toTaste ? 'לפי הטעם' : ''), rawName].filter(Boolean).join(' ');

    return {
      rawName,
      range: scaledRange,
      unit,
      toTaste,
      displayText,
      substituted: false,
    };
  }

  return null;
}

/**
 * Merges ingredients across all recipes into normalized, unit-converted consolidated rows
 * with source provenance and tray check-off aggregation.
 *
 * @param {Array<Object>} recipes
 * @param {Object|null} [trayState]
 * @param {Object} [helpers]
 * @returns {Array<Object>}
 */
export function mergeCookingIngredients(recipes = [], trayState = null, helpers = {}) {
  if (!Array.isArray(recipes) || recipes.length === 0) {
    return [];
  }

  const normalizeNameFn = typeof helpers?.normalizeIngredientName === 'function'
    ? helpers.normalizeIngredientName
    : normalizeIngredientNameDefault;
  const normalizeWebIngFn = typeof helpers?.normalizeWebIngredient === 'function'
    ? helpers.normalizeWebIngredient
    : null;
  const multipliersMap =
    helpers?.servingMultipliersByRecipeId ||
    trayState?.servingMultipliersByRecipeId ||
    {};

  /** @type {Map<string, Object>} */
  const trayByRecipeId = new Map();
  if (trayState && Array.isArray(trayState.items)) {
    for (const item of trayState.items) {
      if (item && typeof item.recipeId === 'string') {
        trayByRecipeId.set(item.recipeId, item);
      }
    }
  }

  /** @type {Map<string, Object>} */
  const mergedMap = new Map();

  for (const recipe of recipes) {
    if (!recipe || typeof recipe !== 'object') continue;
    const recipeId = typeof recipe.id === 'string' ? recipe.id : String(recipe.id || '');
    const recipeTitle = typeof recipe.title === 'string' && recipe.title.trim() ? recipe.title.trim() : 'מתכון';
    const baseServings = Math.max(1, Number(recipe.servings) || 4);
    const multRaw = Number(multipliersMap[recipeId]);
    const multiplier = Number.isFinite(multRaw) && multRaw > 0 ? multRaw : 1;

    const trayItem = trayByRecipeId.get(recipeId) || null;
    const checkedSet = new Set(
      trayItem && Array.isArray(trayItem.checkedIngredients) ? trayItem.checkedIngredients : []
    );
    const substitutions = (trayItem && trayItem.substitutions) || {};

    const ingredients = Array.isArray(recipe.ingredients) ? recipe.ingredients : [];
    for (let idx = 0; idx < ingredients.length; idx++) {
      const ingKey = String(idx);
      const activeSub = substitutions[ingKey] || null;
      const entry = extractIngredientEntry(ingredients[idx], baseServings, multiplier, activeSub, normalizeWebIngFn);
      if (!entry || !entry.rawName) continue;

      const normKey = normalizeNameFn(entry.rawName) || entry.rawName.toLowerCase();
      if (!normKey) continue;

      let group = mergedMap.get(normKey);
      if (!group) {
        group = {
          key: normKey,
          name: normKey,
          buckets: new Map(),
          toTasteLabels: new Set(),
          sources: [],
        };
        mergedMap.set(normKey, group);
      }

      if (entry.range) {
        const spec = resolveUnitSpec(entry.unit, normKey, entry.rawName);
        let bucket = group.buckets.get(spec.family);
        if (!bucket) {
          bucket = {
            family: spec.family,
            canonicalUnit: spec.canonicalUnit,
            hasExplicitCountUnit: spec.canonicalUnit === "יח'",
            min: 0,
            max: 0,
          };
          group.buckets.set(spec.family, bucket);
        }
        if (spec.canonicalUnit === "יח'") {
          bucket.hasExplicitCountUnit = true;
        }
        bucket.min += entry.range.min * spec.factor;
        bucket.max += entry.range.max * spec.factor;
      } else if (entry.toTaste) {
        const label = entry.unit && /^(?:קורט|מעט)$/.test(entry.unit.trim())
          ? entry.unit.trim()
          : 'לפי הטעם';
        group.toTasteLabels.add(label);
      }

      group.sources.push({
        recipeId,
        recipeTitle,
        ingKey,
        displayText: entry.displayText || entry.rawName,
        checked: checkedSet.has(ingKey),
        substituted: entry.substituted,
      });
    }
  }

  const results = [];
  for (const group of mergedMap.values()) {
    const formattedParts = [];
    for (const bucket of group.buckets.values()) {
      const formatted = formatBucket(bucket);
      if (formatted.text) {
        formattedParts.push({
          family: bucket.family,
          amount: formatted.amount,
          max: formatted.max,
          unit: formatted.unit,
          text: formatted.text,
        });
      }
    }

    const toTasteText = group.toTasteLabels.size > 0
      ? (group.toTasteLabels.has('לפי הטעם')
        ? 'לפי הטעם'
        : Array.from(group.toTasteLabels).join(' / '))
      : '';

    const qtySegments = formattedParts.map((p) => p.text);
    if (toTasteText) {
      qtySegments.push(toTasteText);
    }

    const quantityText = qtySegments.join(' + ');
    const displayText = quantityText
      ? (toTasteText && formattedParts.length === 0
        ? `${group.name} (${quantityText})`
        : `${quantityText} ${group.name}`)
      : group.name;

    const allChecked = group.sources.length > 0 && group.sources.every((s) => s.checked);

    results.push({
      key: group.key,
      name: group.name,
      quantityText,
      displayText,
      parts: formattedParts,
      toTaste: group.toTasteLabels.size > 0,
      checked: allChecked,
      sources: group.sources,
    });
  }

  return results;
}
