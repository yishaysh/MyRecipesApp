/**
 * Ingredient Substitution Engine
 * Standalone, zero-dependency ESM module for Hebrew ingredient normalization,
 * clean fraction formatting, static culinary substitutions, kosher conflict detection,
 * and AI-backed fallback with localStorage caching.
 */

export const SUBSTITUTION_TAG_LABELS = {
  closest: 'הכי קרוב בטעם',
  healthy: 'בריא יותר',
  gf: 'ללא גלוטן',
  df: 'ללא חלב',
  vegan: 'טבעוני',
};

export const KOSHER_LABELS = {
  dairy: 'חלבי',
  meat: 'בשרי',
  parve: 'פרווה',
  unsure: 'לא בטוח',
  unknown: 'לא ידוע',
};

export const AI_CACHE_STORAGE_KEY = 'myrecipes_sub_ai_cache_v1';
const AI_CACHE_MAX_ENTRIES = 120;
const AI_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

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
  'שקית', 'שקיות', 'בקבוק', 'כמות', 'של',
]);

const PREP_NOISE_WORDS = new Set([
  'רכה', 'רך', 'מומסת', 'מומס', 'מלוחה', 'מלוח', 'מתוקה', 'קרה', 'קר',
  'חם', 'חמה', 'פושר', 'פושרת', 'טרי', 'טרייה', 'טריים', 'סחוט', 'סחוטה',
  'מגורד', 'מגורדת', 'קצוץ', 'קצוצה', 'גדול', 'גדולה', 'גדולות', 'גדולים',
  'קטן', 'קטנה', 'קטנות', 'קטנים', 'בינוני', 'בינונית', 'בינוניים',
  'בטמפרטורת', 'החדר', 'חדר', 'ללא', 'מלח', 'כתית', 'מעולה', 'דק', 'דקה',
  'מגורען', 'טבעי', 'טבעית', 'גולמית', 'גולמי', 'יבש', 'יבשה', 'יבשים',
  'טריים', 'מוקצפת', 'להקצפה', 'לבישול', 'לאפייה', 'לאפיה', 'לטיגון',
]);

// Ordered multi-word / synonym mappings checked before generic stripping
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
};

/**
 * Normalizes a Hebrew ingredient name by stripping nikud, punctuation,
 * quantities, units, preparation adjectives, and mapping common synonyms/plurals.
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

  // Check exact multi-word / domain rules first
  for (const [pattern, canonical] of EXACT_SYNONYM_RULES) {
    if (pattern.test(text)) {
      return canonical;
    }
  }

  // Strip trailing/extra preparation noise words while preserving at least 1 token
  const filtered = tokens.filter((tok) => !PREP_NOISE_WORDS.has(tok) && !LEADING_UNITS.has(tok));
  const candidateTokens = filtered.length > 0 ? filtered : tokens;
  const candidate = candidateTokens.join(' ');

  for (const [pattern, canonical] of EXACT_SYNONYM_RULES) {
    if (pattern.test(candidate)) {
      return canonical;
    }
  }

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

  // Static substitute object or array of components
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
      // Determine effective unit & multiplier
      let rawQty = parsedAmount * (comp.multiplier ?? 1);
      let targetUnit = comp.unit || cleanUnit;

      // If base unit is weight (גרם) and component defines per100g or uses baseUnit directly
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

  // AI substitute object with optional ratioMultiplier + unitHint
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

/**
 * Static Substitution Table covering 24 common Hebrew baking & cooking staples.
 * Up to 3 substitutes per ingredient.
 */
export const STATIC_SUBSTITUTIONS = {
  ביצה: [
    {
      name: 'רסק תפוחים לא ממותק',
      components: [{ ingredient: 'רסק תפוחים', multiplier: 3, unit: 'כפות' }],
      fallbackRatioText: '3 כפות רסק תפוחים לכל ביצה',
      tags: ['vegan', 'df', 'healthy'],
      note: 'מתאים לעוגות בחושות ומאפינס; מוסיף לחות קלה ורכות.',
      kosherCategory: 'parve',
    },
    {
      name: 'זרעי פשתן טחונים + מים',
      components: [
        { ingredient: 'זרעי פשתן טחונים', multiplier: 1, unit: 'כף' },
        { ingredient: 'מים', multiplier: 3, unit: 'כפות' },
      ],
      fallbackRatioText: '1 כף פשתן טחון + 3 כפות מים לכל ביצה (להמתין 5 דקות)',
      tags: ['vegan', 'df', 'gf', 'healthy'],
      note: 'תחליף קושר מצוין לעוגיות ולחמים; משאיר מעט טעם אגוזי.',
      kosherCategory: 'parve',
    },
    {
      name: 'בננה בשלה מעוכה',
      components: [{ ingredient: 'בננה בשלה מעוכה', multiplier: 0.5, unit: 'יחידה' }],
      fallbackRatioText: '½ בננה בשלה מעוכה לכל ביצה',
      tags: ['vegan', 'df', 'gf', 'closest'],
      note: 'מוסיפה מתיקות טבעית וטעם עדין של בננה; מתאים לפנקייקים ועוגות.',
      kosherCategory: 'parve',
    },
  ],
  חמאה: [
    {
      name: 'שמן קוקוס מוצק/מומס',
      components: [{ ingredient: 'שמן קוקוס', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1 (אותה כמות כמו חמאה)',
      tags: ['df', 'vegan', 'closest'],
      note: 'מעניק פריכות טובה בבצקים; שמן קוקוס מזוכך נטול טעם לוואי.',
      kosherCategory: 'parve',
    },
    {
      name: 'שמן זית עדין / שמן צמחי',
      components: [{ ingredient: 'שמן', multiplier: 0.75 }],
      fallbackRatioText: '¾ מכמות החמאה',
      tags: ['df', 'vegan', 'healthy'],
      note: 'בעוגות בחושות יוצר מרקם לח יותר; לא מתאים לבצק פריך הדורש חמאה קרה.',
      kosherCategory: 'parve',
    },
    {
      name: 'נטורינה / מרגרינה לאפייה',
      components: [{ ingredient: 'נטורינה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['df', 'vegan'],
      note: 'תחליף פרווה ישיר לבצק פריך, שמרים וקרמים.',
      kosherCategory: 'parve',
    },
  ],
  חלב: [
    {
      name: 'חלב שקדים / שיבולת שועל',
      components: [{ ingredient: 'משקה שקדים / שיבולת שועל', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['df', 'vegan', 'closest'],
      note: 'משקה שיבולת שועל נותן סמיכות ומתיקות טבעית הקרובה לחלב רגיל.',
      kosherCategory: 'parve',
    },
    {
      name: 'חלב סויה לא ממותק',
      components: [{ ingredient: 'משקה סויה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['df', 'vegan', 'gf'],
      note: 'עשיר בחלבון ומתנהג כמו חלב פרה באפייה וברטבים.',
      kosherCategory: 'parve',
    },
    {
      name: 'מים + חמאה מומסת',
      components: [
        { ingredient: 'מים', multiplier: 1 },
        { ingredient: 'חמאה מומסת', multiplier: 0.125 },
      ],
      fallbackRatioText: '1 כוס מים + 2 כפות חמאה לכל כוס חלב',
      tags: ['closest'],
      note: 'פתרון זמין כשנגמר החלב; שומר על השומן הדרוש לבצק.',
      kosherCategory: 'dairy',
    },
  ],
  'שמנת מתוקה': [
    {
      name: 'חלב + חמאה מומסת',
      components: [
        { ingredient: 'חלב', multiplier: 0.75 },
        { ingredient: 'חמאה מומסת', multiplier: 0.25 },
      ],
      fallbackRatioText: '¾ כוס חלב + ¼ כוס חמאה מומסת לכל כוס שמנת',
      tags: ['closest'],
      note: 'מתאים לבישול, פסטה ואפייה; אינו מתאים להקצפה לקצפת.',
      kosherCategory: 'dairy',
    },
    {
      name: 'קרם קוקוס (אחוז שומן גבוה)',
      components: [{ ingredient: 'קרם קוקוס', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['df', 'vegan', 'gf'],
      note: 'ניתן להקציף לאחר קירור של לילה במקרר; מוסיף ארומה עדינה של קוקוס.',
      kosherCategory: 'parve',
    },
    {
      name: 'שמנת צמחית לבישול / להקצפה',
      components: [{ ingredient: 'שמנת צמחית', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['df', 'vegan'],
      note: 'פתרון פרווה ישיר לקינוחים ורטבים חמים.',
      kosherCategory: 'parve',
    },
  ],
  'שמנת חמוצה': [
    {
      name: 'יוגורט יווני טבעי',
      components: [{ ingredient: 'יוגורט יווני', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest', 'healthy'],
      note: 'מעניק חמיצות ומרקם סמיך דומה עם פחות שומן.',
      kosherCategory: 'dairy',
    },
    {
      name: 'רוויון',
      components: [{ ingredient: 'רוויון', multiplier: 0.75 }],
      fallbackRatioText: '¾ מכמות השמנת החמוצה',
      tags: ['healthy'],
      note: 'דליל יותר משמנת, לכן מפחיתים מעט את הכמות בעוגות בחושות.',
      kosherCategory: 'dairy',
    },
    {
      name: 'קרם קוקוס + מיץ לימון',
      components: [
        { ingredient: 'קרם קוקוס', multiplier: 1 },
        { ingredient: 'מיץ לימון', multiplier: 0.0625 },
      ],
      fallbackRatioText: '1 כוס קרם קוקוס + 1 כף מיץ לימון לכל כוס שמנת',
      tags: ['df', 'vegan', 'gf'],
      note: 'הלימון מעניק את החמיצות האופיינית בגרסה פרווה.',
      kosherCategory: 'parve',
    },
  ],
  רוויון: [
    {
      name: 'חלב + מיץ לימון / חומץ',
      components: [
        { ingredient: 'חלב', multiplier: 1 },
        { ingredient: 'מיץ לימון', multiplier: 0.0625 },
      ],
      fallbackRatioText: '1 כוס חלב + 1 כף מיץ לימון (להמתין 5 דקות)',
      tags: ['closest'],
      note: 'התחליף הקלאסי שמחקה במדויק את החומציות של הרוויון באפייה.',
      kosherCategory: 'dairy',
    },
    {
      name: 'יוגורט מדולל במים/חלב',
      components: [
        { ingredient: 'יוגורט', multiplier: 0.75 },
        { ingredient: 'מים', multiplier: 0.25 },
      ],
      fallbackRatioText: '¾ כוס יוגורט + ¼ כוס מים לכל כוס רוויון',
      tags: ['healthy'],
      note: 'יוצר מרקם רך ואוורירי בפנקייקים ועוגות.',
      kosherCategory: 'dairy',
    },
    {
      name: 'חלב סויה + מיץ לימון',
      components: [
        { ingredient: 'משקה סויה', multiplier: 1 },
        { ingredient: 'מיץ לימון', multiplier: 0.0625 },
      ],
      fallbackRatioText: '1 כוס חלב סויה + 1 כף מיץ לימון',
      tags: ['df', 'vegan'],
      note: 'חלב סויה מתגבש מעט עם הלימון בדיוק כמו רוויון אמיתי.',
      kosherCategory: 'parve',
    },
  ],
  סוכר: [
    {
      name: 'סוכר חום',
      components: [{ ingredient: 'סוכר חום', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest'],
      note: 'יוצר עוגיות רכות ולחות יותר עם גוון קרמלי קל.',
      kosherCategory: 'parve',
    },
    {
      name: 'דבש / מייפל טבעי',
      components: [{ ingredient: 'דבש / סירופ מייפל', multiplier: 0.75 }],
      fallbackRatioText: '¾ מכמות הסוכר (ולהפחית מעט נוזלים)',
      tags: ['healthy', 'gf'],
      note: 'מתוק יותר מסוכר; כדאי להנמיך את חום התנור ב-10 מעלות למניעת השחמת יתר.',
      kosherCategory: 'parve',
    },
    {
      name: 'סוכר קוקוס',
      components: [{ ingredient: 'סוכר קוקוס', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['healthy', 'vegan', 'gf'],
      note: 'בעל אינדקס גליקמי נמוך יותר וטעם עדין של קרמל.',
      kosherCategory: 'parve',
    },
  ],
  'סוכר חום': [
    {
      name: 'סוכר לבן + סילאן / מולסה',
      components: [
        { ingredient: 'סוכר לבן', multiplier: 1 },
        { ingredient: 'סילאן', multiplier: 0.0625 },
      ],
      fallbackRatioText: '1 כוס סוכר לבן + 1 כף סילאן לכל כוס סוכר חום',
      tags: ['closest'],
      note: 'משחזר את הלחות והטעם העמוק של סוכר חום כהה.',
      kosherCategory: 'parve',
    },
    {
      name: 'סוכר קוקוס',
      components: [{ ingredient: 'סוכר קוקוס', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['healthy', 'vegan'],
      note: 'דומה מאוד בצבע ובטעם הקרמלי.',
      kosherCategory: 'parve',
    },
    {
      name: 'סוכר לבן',
      components: [{ ingredient: 'סוכר לבן', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['vegan'],
      note: 'המאפה יצא בהיר יותר ומעט פחות לח ופאדג׳י.',
      kosherCategory: 'parve',
    },
  ],
  קמח: [
    {
      name: 'קמח כוסמין לבן/מלא',
      components: [{ ingredient: 'קמח כוסמין', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest', 'healthy'],
      note: 'כוסמין לבן זהה כמעט לחלוטין לקמח לבן; בכוסמין מלא מומלץ להוסיף כף נוזלים לכוס.',
      kosherCategory: 'parve',
    },
    {
      name: 'קמח שיבולת שועל טחון דק',
      components: [{ ingredient: 'קמח שיבולת שועל', multiplier: 1.1 }],
      fallbackRatioText: '1 כוס + 1–2 כפות לכל כוס קמח',
      tags: ['healthy', 'gf'],
      note: 'מתאים לעוגות בחושות ופנקייקים; מעניק מרקם רך ומשביע.',
      kosherCategory: 'parve',
    },
    {
      name: 'תערובת קמח ללא גלוטן (1:1)',
      components: [{ ingredient: 'קמח ללא גלוטן', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['gf', 'closest'],
      note: 'לוודא שהתערובת מכילה קסנטן גאם ליציבות הבצק.',
      kosherCategory: 'parve',
    },
  ],
  'אבקת אפייה': [
    {
      name: 'סודה לשתייה + מיץ לימון / חומץ',
      components: [
        { ingredient: 'סודה לשתייה', multiplier: 0.25 },
        { ingredient: 'מיץ לימון', multiplier: 0.5 },
      ],
      fallbackRatioText: '¼ כפית סודה לשתייה + ½ כפית מיץ לימון לכל כפית אבקת אפייה',
      tags: ['closest', 'gf'],
      note: 'יש לאפות מיד לאחר הערבוב כי התגובה הכימית מתחילה מיידית.',
      kosherCategory: 'parve',
    },
    {
      name: 'סודה לשתייה + יוגורט/רוויון',
      components: [{ ingredient: 'סודה לשתייה', multiplier: 0.25 }],
      fallbackRatioText: '¼ כפית סודה לשתייה (אם יש במתכון יוגורט או רוויון)',
      tags: ['closest'],
      note: 'עובד רק כשיש מרכיב חומצי בבלילה.',
      kosherCategory: 'dairy',
    },
    {
      name: 'החלפה לקמח תופח',
      components: [],
      fallbackRatioText: 'המרה לקמח תופח במקום קמח רגיל + אבקת אפייה',
      tags: ['closest'],
      note: 'קמח תופח כבר מכיל ככפית אבקת אפייה לכל כוס קמח.',
      kosherCategory: 'parve',
    },
  ],
  'סודה לשתייה': [
    {
      name: 'אבקת אפייה',
      components: [{ ingredient: 'אבקת אפייה', multiplier: 3 }],
      fallbackRatioText: 'פי 3 כמות אבקת אפייה (3 כפיות במקום כפית סודה)',
      tags: ['closest'],
      note: 'עובד היטב בעוגות בחושות; עשוי להיות מעט פחות פריך בעוגיות.',
      kosherCategory: 'parve',
    },
    {
      name: 'חלבון ביצה מוקצף',
      components: [{ ingredient: 'חלבון ביצה מוקצף', multiplier: 1, unit: 'יחידה' }],
      fallbackRatioText: 'חלבון מוקצף להעלאת אווריריות הבלילה',
      tags: ['gf', 'df'],
      note: 'מוסיף אווריריות מכנית ללא צורך בחומר התפחה כימי.',
      kosherCategory: 'parve',
    },
  ],
  שמרים: [
    {
      name: 'אבקת אפייה (להתפחה מהירה)',
      components: [{ ingredient: 'אבקת אפייה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1 במשקל/נפח (ללחמים מהירים)',
      tags: ['closest'],
      note: 'חוסך זמן התפחה; המרקם יהיה צפוף יותר ודומה ללחם סודה.',
      kosherCategory: 'parve',
    },
    {
      name: 'שמרים טריים ↔ יבשים',
      components: [{ ingredient: 'שמרים טריים (במקום יבשים: פי 3)', multiplier: 3 }],
      fallbackRatioText: '1 כף שמרים יבשים (10 גרם) = 30 גרם שמרים טריים',
      tags: ['closest', 'vegan'],
      note: 'אם מחליפים מטריים ליבשים, מחלקים את הכמות ב-3.',
      kosherCategory: 'parve',
    },
  ],
  דבש: [
    {
      name: 'סילאן טבעי',
      components: [{ ingredient: 'סילאן', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['vegan', 'closest'],
      note: 'תחליף טבעוני מצוין עם צבע עמוק ומתיקות מאוזנת.',
      kosherCategory: 'parve',
    },
    {
      name: 'סירופ מייפל טבעי',
      components: [{ ingredient: 'סירופ מייפל', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['vegan', 'healthy'],
      note: 'דליל מעט מדבש ובעל ארומה ייחודית.',
      kosherCategory: 'parve',
    },
    {
      name: 'סירופ אגבה',
      components: [{ ingredient: 'סירופ אגבה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['vegan'],
      note: 'טעם נייטרלי יותר מסילאן; מתאים במיוחד למשקאות ורטבים.',
      kosherCategory: 'parve',
    },
  ],
  שמן: [
    {
      name: 'חמאה מומסת',
      components: [{ ingredient: 'חמאה מומסת', multiplier: 1.25 }],
      fallbackRatioText: '1¼ מכמות השמן (כ-25% יותר)',
      tags: ['closest'],
      note: 'חמאה מכילה כ-20% מים, לכן מוסיפים מעט יותר; משדרג טעם בעוגות.',
      kosherCategory: 'dairy',
    },
    {
      name: 'רסק תפוחים (לעוגות)',
      components: [{ ingredient: 'רסק תפוחים', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1 (או החלפת חצי מהכמות)',
      tags: ['healthy', 'vegan', 'df'],
      note: 'מפחית שומן וקלוריות משמעותית ושומר על עוגה לחה.',
      kosherCategory: 'parve',
    },
    {
      name: 'שמן קוקוס מומס',
      components: [{ ingredient: 'שמן קוקוס מומס', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['vegan', 'df'],
      note: 'מתקשה בקירור, מתאים במיוחד לקינוחים ועוגיות.',
      kosherCategory: 'parve',
    },
  ],
  'שמן זית': [
    {
      name: 'שמן אבוקדו',
      components: [{ ingredient: 'שמן אבוקדו', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['healthy', 'closest', 'vegan'],
      note: 'עמיד בחום גבוה ובעל פרופיל שומנים בריא וטעם עדין.',
      kosherCategory: 'parve',
    },
    {
      name: 'שמן קנולה / חמניות',
      components: [{ ingredient: 'שמן צמחי', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['vegan', 'df'],
      note: 'טעם נייטרלי לחלוטין לטיגון, צלייה ואפייה.',
      kosherCategory: 'parve',
    },
    {
      name: 'חמאה מומסת (לצלייה/הקפצה)',
      components: [{ ingredient: 'חמאה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest'],
      note: 'מוסיף טעם עשיר לירקות ופסטות; להקפיד לא לשרוף בחום גבוה מדי.',
      kosherCategory: 'dairy',
    },
  ],
  'פירורי לחם': [
    {
      name: 'שיבולת שועל דקה / טחונה גס',
      components: [{ ingredient: 'שיבולת שועל דקה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['healthy', 'gf'],
      note: 'מצוין לקציצות או ציפוי אפוי (לוודא שיבולת שועל ללא גלוטן במידת הצורך).',
      kosherCategory: 'parve',
    },
    {
      name: 'קמח שקדים / אגוזים טחונים',
      components: [{ ingredient: 'קמח שקדים', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['gf', 'healthy', 'vegan'],
      note: 'יוצר ציפוי פריך ועשיר בטעם ללא גלוטן.',
      kosherCategory: 'parve',
    },
    {
      name: 'קורנפלקס מרוסק (לא ממותק)',
      components: [{ ingredient: 'קורנפלקס מרוסק', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest'],
      note: 'נותן קריספיות מעולה לשניצלים ולמאפים מלוחים.',
      kosherCategory: 'parve',
    },
  ],
  'מיץ לימון': [
    {
      name: 'חומץ תפוחים / חומץ לבן',
      components: [{ ingredient: 'חומץ תפוחים', multiplier: 0.5 }],
      fallbackRatioText: 'חצי מכמות מיץ הלימון',
      tags: ['closest', 'vegan'],
      note: 'חומצי יותר מלימון, לכן מתחילים בחצי כמות.',
      kosherCategory: 'parve',
    },
    {
      name: 'מיץ ליים',
      components: [{ ingredient: 'מיץ ליים', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest', 'vegan', 'gf'],
      note: 'תחליף כמעט זהה ברמת החמיצות והרעננות.',
      kosherCategory: 'parve',
    },
    {
      name: 'יין לבן יבש (בבישול)',
      components: [{ ingredient: 'יין לבן יבש', multiplier: 2 }],
      fallbackRatioText: 'פי 2 כמות (ברטבים מבושלים)',
      tags: ['vegan'],
      note: 'מעניק חמיצות עדינה ועומק טעם לרטבים.',
      kosherCategory: 'parve',
    },
  ],
  חומץ: [
    {
      name: 'מיץ לימון טרי',
      components: [{ ingredient: 'מיץ לימון', multiplier: 2 }],
      fallbackRatioText: 'פי 2 כמות מיץ לימון',
      tags: ['closest', 'healthy', 'vegan'],
      note: 'מרענן מאוד בסלטים ומרינדות; בשימוש עם סודה לשתייה עובד מצוין.',
      kosherCategory: 'parve',
    },
    {
      name: 'מיץ ליים',
      components: [{ ingredient: 'מיץ ליים', multiplier: 2 }],
      fallbackRatioText: 'פי 2 כמות מיץ ליים',
      tags: ['vegan', 'gf'],
      note: 'מתאים במיוחד למטבח אסייתי ומקסיקני.',
      kosherCategory: 'parve',
    },
    {
      name: 'יין לבן יבש (בבישול)',
      components: [{ ingredient: 'יין לבן', multiplier: 2 }],
      fallbackRatioText: 'פי 2 כמות',
      tags: ['vegan'],
      note: 'עדין יותר מחומץ; מתאים להקפצות ורטבים.',
      kosherCategory: 'parve',
    },
  ],
  'יין לבן': [
    {
      name: 'ציר ירקות / עוף + מיץ לימון',
      components: [
        { ingredient: 'ציר ירקות', multiplier: 1 },
        { ingredient: 'מיץ לימון', multiplier: 0.0625 },
      ],
      fallbackRatioText: 'יחס 1:1 ציר + כף מיץ לימון לכל כוס',
      tags: ['closest', 'healthy'],
      note: 'ללא אלכוהול; הלימון מדמה את החמיצות של היין.',
      kosherCategory: 'parve',
    },
    {
      name: 'מיץ תפוחים טבעי + מעט חומץ',
      components: [
        { ingredient: 'מיץ תפוחים', multiplier: 1 },
        { ingredient: 'חומץ תפוחים', multiplier: 0.05 },
      ],
      fallbackRatioText: '1 כוס מיץ תפוחים + כפית חומץ',
      tags: ['vegan', 'gf'],
      note: 'מוסיף מתיקות עדינה לצד חמיצות מאוזנת.',
      kosherCategory: 'parve',
    },
  ],
  'יין אדום': [
    {
      name: 'ציר בקר / ירקות + חומץ בלסמי',
      components: [
        { ingredient: 'ציר ירקות / בקר', multiplier: 1 },
        { ingredient: 'חומץ בלסמי', multiplier: 0.0625 },
      ],
      fallbackRatioText: 'יחס 1:1 ציר + כף חומץ בלסמי לכל כוס',
      tags: ['closest'],
      note: 'מעניק צבע עמוק וחמיצות ללא אלכוהול.',
      kosherCategory: 'unsure',
    },
    {
      name: 'מיץ רימונים / ענבים ללא סוכר',
      components: [{ ingredient: 'מיץ רימונים טבעי', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['vegan', 'gf'],
      note: 'מצוין לתבשילי קדירה וצלי; ניתן להוסיף כפית חומץ לאיזון מתיקות.',
      kosherCategory: 'parve',
    },
  ],
  טחינה: [
    {
      name: 'חמאת שקדים / קשיו טבעית',
      components: [{ ingredient: 'חמאת שקדים', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest', 'vegan', 'gf', 'healthy'],
      note: 'מרקם קרמי דומה וטעם עדין ומעט מתקתק יותר (מעולה בקינוחים).',
      kosherCategory: 'parve',
    },
    {
      name: 'חמאת בוטנים טבעית',
      components: [{ ingredient: 'חמאת בוטנים טבעית', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['vegan', 'gf'],
      note: 'מתאים לרטבים אסייתיים ולמאפים מתוקים; טעם בוטנים מורגש.',
      kosherCategory: 'parve',
    },
    {
      name: 'יוגורט יווני (לרטבים מלוחים)',
      components: [{ ingredient: 'יוגורט יווני', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['healthy'],
      note: 'למטבלים וסלטים קלים יותר עם פחות קלוריות.',
      kosherCategory: 'dairy',
    },
  ],
  יוגורט: [
    {
      name: 'שמנת חמוצה',
      components: [{ ingredient: 'שמנת חמוצה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest'],
      note: 'עשיר ושומני יותר מיוגורט; מעולה לעוגות ולמטבלים.',
      kosherCategory: 'dairy',
    },
    {
      name: 'יוגורט קוקוס / סויה טבעי',
      components: [{ ingredient: 'יוגורט סויה / קוקוס', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['df', 'vegan', 'gf'],
      note: 'תחליף פרווה ישיר לאפייה ולקערות בוקר.',
      kosherCategory: 'parve',
    },
    {
      name: 'רוויון',
      components: [{ ingredient: 'רוויון', multiplier: 0.75 }],
      fallbackRatioText: '¾ מכמות היוגורט',
      tags: ['healthy'],
      note: 'דליל יותר, לכן מומלץ להפחית מעט מהכמות בבלילות.',
      kosherCategory: 'dairy',
    },
  ],
  'גבינת שמנת': [
    {
      name: 'גבינת ריקוטה + יוגורט יווני',
      components: [
        { ingredient: 'ריקוטה', multiplier: 0.75 },
        { ingredient: 'יוגורט יווני', multiplier: 0.25 },
      ],
      fallbackRatioText: '¾ ריקוטה + ¼ יוגורט יווני',
      tags: ['healthy', 'closest'],
      note: 'מומלץ לסנן את הריקוטה קודם מנוזלים לקבלת יציבות.',
      kosherCategory: 'dairy',
    },
    {
      name: 'מסקרפונה',
      components: [{ ingredient: 'מסקרפונה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest'],
      note: 'עשיר וקטיפתי יותר, אידיאלי לעוגות גבינה וקינוחים.',
      kosherCategory: 'dairy',
    },
    {
      name: 'גבינת שמנת טבעונית (קשיו/סויה)',
      components: [{ ingredient: 'גבינת שמנת טבעונית', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['df', 'vegan', 'gf'],
      note: 'תחליף פרווה מלא לממרחים ועוגות.',
      kosherCategory: 'parve',
    },
  ],
  קורנפלור: [
    {
      name: 'קמח תפוחי אדמה',
      components: [{ ingredient: 'קמח תפוחי אדמה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['closest', 'gf', 'vegan'],
      note: 'כשר לפסח ומסמיך רטבים במהירות; לא להרתיח יתר על המידה.',
      kosherCategory: 'parve',
    },
    {
      name: 'קמח לבן רגיל (להסמכה)',
      components: [{ ingredient: 'קמח לבן', multiplier: 2 }],
      fallbackRatioText: 'פי 2 כמות קמח לבן',
      tags: ['vegan'],
      note: 'מסמיך רטבים למרקם אטום מעט יותר מקורנפלור.',
      kosherCategory: 'parve',
    },
    {
      name: 'אבקת טפיוקה / ארארוט',
      components: [{ ingredient: 'קמח טפיוקה', multiplier: 1 }],
      fallbackRatioText: 'יחס 1:1',
      tags: ['gf', 'vegan', 'healthy'],
      note: 'יוצר ברק חלק ברטבים ופירות מבושלים.',
      kosherCategory: 'parve',
    },
  ],
};

/**
 * Looks up static substitutes for a given ingredient, computing exact scaled quantities.
 */
export function getStaticSubstitutes({ ingredientName, amount, unit, displayText } = {}) {
  const normalizedKey = normalizeHebrewIngredientName(ingredientName || displayText || '');
  const list = normalizedKey ? STATIC_SUBSTITUTIONS[normalizedKey] : null;
  if (!list || list.length === 0) {
    return {
      matched: false,
      normalizedKey,
      substitutes: [],
    };
  }

  const substitutes = list.slice(0, 3).map((item) => ({
    name: item.name,
    components: item.components,
    fallbackRatioText: item.fallbackRatioText,
    computedAmount: computeSubstituteAmount(amount, unit, item),
    tags: item.tags,
    tagLabels: item.tags.map((t) => SUBSTITUTION_TAG_LABELS[t] || t),
    note: item.note,
    kosherCategory: item.kosherCategory,
    isStatic: true,
  }));

  return {
    matched: true,
    normalizedKey,
    substitutes,
  };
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
  if (!normalizedKey || !Array.isArray(substitutes)) return;
  const map = readAiCacheMap();
  const keys = Object.keys(map);
  if (keys.length >= AI_CACHE_MAX_ENTRIES && !map[normalizedKey]) {
    // Evict oldest entry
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

/**
 * Fetches AI-generated ingredient substitutes via backend fallback,
 * using localStorage ('myrecipes_sub_ai_cache_v1') keyed by normalized ingredient name.
 */
export async function fetchAiSubstitutes({
  ingredientName,
  amount,
  unit,
  recipeTitle,
  recipeKosher,
  apiBase = '',
} = {}) {
  const rawName = typeof ingredientName === 'string' ? ingredientName.trim() : '';
  const normalizedKey = normalizeHebrewIngredientName(rawName) || rawName.toLowerCase();

  if (!rawName) {
    return { ok: false, errorHebrew: 'לא צוין שם מצרך לחיפוש תחליפים.' };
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
      errorHebrew: 'אין חיבור לאינטרנט. הצעות AI זמינות רק בחיבור לרשת.',
    };
  }

  const baseUrl = typeof apiBase === 'string' ? apiBase.replace(/\/+$/, '') : '';
  const endpoint = `${baseUrl}/api/v1/recipes/ingredient-substitutes`;

  try {
    const signal =
      typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(7000)
        : undefined;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ingredientName: rawName,
        recipeTitle: typeof recipeTitle === 'string' && recipeTitle.trim() ? recipeTitle.trim() : undefined,
        kosherConstraint:
          recipeKosher && recipeKosher !== 'unknown' ? recipeKosher : undefined,
      }),
      signal,
    });

    if (!res.ok) {
      let serverMsg = '';
      try {
        const errBody = await res.json();
        serverMsg = errBody?.message || '';
      } catch {
        // ignore
      }
      if (res.status === 429) {
        return {
          ok: false,
          errorHebrew: serverMsg || 'בוצעו יותר מדי בקשות בדקה האחרונה. נסו שוב בעוד רגע.',
        };
      }
      if (res.status === 504) {
        return {
          ok: false,
          errorHebrew: 'הבקשה ל-AI ארכה זמן רב מדי. נסו שוב בעוד מספר שניות.',
        };
      }
      return {
        ok: false,
        errorHebrew: serverMsg || 'שירות הצעות התחליפים אינו זמין כרגע. נסו שוב מאוחר יותר.',
      };
    }

    const data = await res.json();
    const rawList = Array.isArray(data?.substitutes) ? data.substitutes : [];
    if (rawList.length === 0) {
      return {
        ok: false,
        errorHebrew: 'לא נמצאו תחליפים מתאימים למצרך זה.',
      };
    }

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
        errorHebrew: 'החיבור לשרת ארך זמן רב מדי (Timeout). נסו שוב.',
      };
    }
    return {
      ok: false,
      errorHebrew: 'שגיאת תקשורת בעת חיפוש תחליפי AI. בדקו את החיבור לרשת.',
    };
  }
}
