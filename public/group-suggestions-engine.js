/**
 * Smart Group Suggestions Engine
 * Standalone, zero-dependency, zero-DOM, zero-network ES module
 * for deterministic, explainable recipe-to-group suggestions and
 * bulk "Organize my book" planning.
 */

export const SUGGESTION_CONFIG = {
  ruleWeight: 0.62,
  similarityWeight: 0.26,
  timeProximityWeight: 0.12,
  minConfidenceThreshold: 0.42,
  highConfidenceThreshold: 0.68,
  maxSuggestions: 2,
  movedOutPenaltyPerHit: 0.22,
  defaultQuickMaxMinutes: 20,
};

const NIQQUD_REGEX = /[\u0591-\u05C7]/g;
const QUOTES_REGEX = /["'״׳`]/g;
const PUNCTUATION_REGEX = /[,.;:!?/\\\-–—_*+~|•·()[\]{}]/g;
const QUANTITY_REGEX =
  /(?:\d+(?:[.,/]\d+)?(?:\s*[-–—]\s*\d+(?:[.,/]\d+)?)?|[½¼¾⅓⅔⅛⅜⅝⅞])/g;
const HEBREW_WORD_REGEX = /^[\u05D0-\u05EA]+$/;

const FINAL_LETTER_MAP = {
  ך: 'כ',
  ם: 'מ',
  ן: 'נ',
  ף: 'פ',
  ץ: 'צ',
};

const FINAL_LETTER_REGEX = /[ךםןףץ]/g;

// Protected roots that must NOT have leading Hebrew prefixes (ה,ו,ב,ל,מ,ש) stripped
const PROTECTED_HEBREW_ROOTS = new Set([
  'מלח',
  'בצל',
  'ביצה',
  'בשר',
  'בטטה',
  'לחם',
  'לימון',
  'וניל',
  'שמן',
  'שום',
  'מרק',
  'מתוק',
  'מהיר',
  'שבת',
  // Common culinary words beginning with prefix letters
  'שוקולד',
  'שמנת',
  'שניצל',
  'שמרים',
  'שעועית',
  'שקד',
  'שקדים',
  'שזיף',
  'שרי',
  'שיבולת',
  'שומר',
  'שישי',
  'שועל',
  'שפונדרה',
  'שווארמה',
  'שוק',
  'בננה',
  'ברוקולי',
  'בראוניז',
  'בצק',
  'בורקס',
  'בזיליקום',
  'בריא',
  'בריאות',
  'בשרי',
  'בקר',
  'בולונז',
  'בייגל',
  'באבקה',
  'בורי',
  'בקלה',
  'מייפל',
  'מאפה',
  'מאפים',
  'מנגל',
  'מנגו',
  'מוצרלה',
  'מלפפון',
  'מיונז',
  'ממרח',
  'משמש',
  'משפחה',
  'מוס',
  'מסקרפונה',
  'מרנג',
  'מאפינס',
  'מלוואח',
  'מקרוני',
  'מינסטרונה',
  'ממולאים',
  'מפרום',
  'מושט',
  'מוסר',
  'מקרל',
  'מרגז',
  'לזניה',
  'לבנה',
  'לברק',
  'לביבות',
  'לינגוויני',
  'לחמניה',
  'לחמניות',
  'לוטוס',
  'המבורגר',
  'הודו',
  'ויניגרט',
  'וופל',
]);

// Irregular plural/singular mappings (checked before final-letter normalization)
const IRREGULAR_HEBREW_MAP = new Map([
  ['עגבניות', 'עגבניה'],
  ['ביצים', 'ביצה'],
  ['עוגיות', 'עוגיה'],
  ['דגים', 'דג'],
  ['סלטים', 'סלט'],
  ['מרקים', 'מרק'],
  ['קינוחים', 'קינוח'],
  ['עוגות', 'עוגה'],
  ['פסטות', 'פסטה'],
  ['עופות', 'עוף'],
  ['פרגיות', 'פרגית'],
  ['שניצלים', 'שניצל'],
  ['קציצות', 'קציצה'],
  ['לביבות', 'לביבה'],
  ['לחמניות', 'לחמניה'],
  ['לחמים', 'לחם'],
  ['מאפים', 'מאפה'],
  ['מתוקים', 'מתוק'],
  ['מהירות', 'מהיר'],
  ['מהירים', 'מהיר'],
  ['ירקות', 'ירק'],
  ['פירות', 'פרי'],
  ['בצלים', 'בצל'],
  ['שקדים', 'שקד'],
  ['אגוזים', 'אגוז'],
  ['תפוחים', 'תפוח'],
  ['גזרים', 'גזר'],
  ['קישואים', 'קישוא'],
  ['מלפפונים', 'מלפפון'],
  ['פלפלים', 'פלפל'],
  ['פטריות', 'פטריה'],
  ['תבלינים', 'תבלין'],
  ['גבינות', 'גבינה'],
  ['עדשים', 'עדשה'],
  ['חומוסים', 'חומוס'],
  ['תפוחי', 'תפוח'],
  ['חגים', 'חג'],
  ['ילדים', 'ילד'],
  ['כרעיים', 'כרע'],
  ['שוקיים', 'שוק'],
  ['כנפיים', 'כנף'],
  ['צלעות', 'צלע'],
  ['נקניקיות', 'נקניקיה'],
  ['עוגת', 'עוגה'],
  ['מרק', 'מרק'],
  ['סלט', 'סלט'],
]);

const HEBREW_PREFIXES = new Set(['ה', 'ו', 'ב', 'ל', 'מ', 'ש']);

// Words that should not have ים/ות stripped because they are part of the root
const NO_PLURAL_STRIP = new Set([
  'שמרים',
  'בריאות',
  'טעימות',
  'מתיקות',
  'איכות',
  'כמות',
  'דקות',
  'חמות',
  'לימון',
]);

// Measurement units & generic words excluded from similarity tokens
const STOP_AND_UNIT_WORDS = new Set([
  'כוס',
  'כוסות',
  'כף',
  'כפות',
  'כפית',
  'כפיות',
  'גרם',
  'גר',
  'קג',
  'קילו',
  'קילוגרם',
  'מל',
  'ליטר',
  'יחידות',
  'יחידה',
  'יח',
  'חבילה',
  'חבילות',
  'חב',
  'קורט',
  'חופן',
  'שיני',
  'שן',
  'פרוסות',
  'פרוסה',
  'קופסה',
  'קופסא',
  'פחית',
  'שקית',
  'צרור',
  'ענף',
  'גבעול',
  'ראש',
  'קמצוץ',
  'חצי',
  'רבע',
  'שליש',
  'שני',
  'שתי',
  'של',
  'מעט',
  'קצת',
  'לפי',
  'טעם',
  'עם',
  'על',
  'את',
  'או',
  'גם',
  'רק',
  'זה',
  'זאת',
  'אלה',
  'הכי',
  'טעים',
  'טעימה',
  'טעימים',
  'מתכון',
  'בסגנון',
  'ביתי',
  'ביתית',
  'מדהים',
  'מושלם',
  'מושלמת',
  'גדול',
  'גדולה',
  'קטן',
  'קטנה',
  'בינוני',
  'בינונית',
  'טרי',
  'טריה',
  'טריים',
  'קצוץ',
  'קצוצה',
  'קצוצים',
  'חתוך',
  'חתוכה',
  'חתוכים',
  'מגורד',
  'מגורדת',
  'פרוס',
  'פרוסה',
  'מבושל',
  'מבושלת',
  // Common staples ignored in Jaccard similarity to prevent spurious overlap
  'מלח',
  'פלפל',
  'שחור',
  'לבן',
  'מים',
  'שמן',
  // English units & stopwords
  'cup',
  'cups',
  'tbsp',
  'tsp',
  'gram',
  'grams',
  'kg',
  'ml',
  'liter',
  'oz',
  'lb',
  'pinch',
  'clove',
  'slice',
  'piece',
  'can',
  'pack',
  'the',
  'and',
  'with',
  'for',
  'from',
  'recipe',
  'easy',
  'best',
  'salt',
  'pepper',
  'water',
  'oil',
]);

function normalizeFinalLetters(word) {
  return word.replace(FINAL_LETTER_REGEX, (ch) => FINAL_LETTER_MAP[ch] || ch);
}

/**
 * Normalizes a single Hebrew or Latin token for deterministic matching.
 * - Trims, lowercases Latin, strips niqqud, punctuation, quotes, and gershayim.
 * - Strips common Hebrew prefixes (ה, ו, ב, ל, מ, ש) safely when length >= 4
 *   and the word is not a protected root.
 * - Applies simple plural/singular normalization + irregular Hebrew mappings.
 * - Normalizes Hebrew final letters (ך->כ, ם->מ, ן->נ, ף->פ, ץ->צ).
 */
export function normalizeHebrewToken(raw) {
  if (raw == null) return '';
  let token = String(raw)
    .trim()
    .toLowerCase()
    .replace(NIQQUD_REGEX, '')
    .replace(QUOTES_REGEX, '')
    .replace(PUNCTUATION_REGEX, ' ')
    .trim();

  if (!token) return '';
  if (token.includes(' ')) {
    token = token.split(/\s+/)[0] || '';
  }
  if (!token) return '';

  if (HEBREW_WORD_REGEX.test(token)) {
    // Check irregular map before prefix stripping
    if (IRREGULAR_HEBREW_MAP.has(token)) {
      return normalizeFinalLetters(IRREGULAR_HEBREW_MAP.get(token));
    }

    // Safely strip one leading prefix if not a protected root
    if (
      token.length >= 4 &&
      !PROTECTED_HEBREW_ROOTS.has(token) &&
      HEBREW_PREFIXES.has(token[0])
    ) {
      const stripped = token.slice(1);
      if (stripped.length >= 3) {
        token = stripped;
      }
    }

    // Re-check irregular map after prefix stripping (e.g. "העגבניות" -> "עגבניות" -> "עגבניה")
    if (IRREGULAR_HEBREW_MAP.has(token)) {
      return normalizeFinalLetters(IRREGULAR_HEBREW_MAP.get(token));
    }

    // Simple plural suffix stripping when safe
    if (!PROTECTED_HEBREW_ROOTS.has(token) && !NO_PLURAL_STRIP.has(token)) {
      if (token.endsWith('ים') && token.length >= 5) {
        token = token.slice(0, -2);
      } else if (token.endsWith('ות') && token.length >= 5) {
        token = token.slice(0, -2);
      }
    }

    return normalizeFinalLetters(token);
  }

  // Latin token normalization
  if (token.length >= 4 && token.endsWith('s') && !token.endsWith('ss')) {
    token = token.slice(0, -1);
  }
  return token;
}

const NORMALIZED_STOP_WORDS = new Set(
  Array.from(STOP_AND_UNIT_WORDS, (w) => normalizeHebrewToken(w)).filter(Boolean)
);

function cleanPhraseText(raw) {
  if (raw == null) return '';
  return String(raw)
    .toLowerCase()
    .replace(NIQQUD_REGEX, '')
    .replace(QUOTES_REGEX, '')
    .replace(PUNCTUATION_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeText(raw, { keepStopWords = false } = {}) {
  const cleaned = cleanPhraseText(raw).replace(QUANTITY_REGEX, ' ');
  if (!cleaned) return [];
  const parts = cleaned.split(/\s+/);
  const result = [];
  for (let i = 0; i < parts.length; i++) {
    const rawWord = parts[i];
    if (!rawWord || /^\d+$/.test(rawWord)) continue;
    const norm = normalizeHebrewToken(rawWord);
    if (!norm || norm.length < 2) continue;
    if (!keepStopWords && NORMALIZED_STOP_WORDS.has(norm)) continue;
    result.push({ norm, display: rawWord });
  }
  return result;
}

function normalizeSet(list) {
  return new Set(list.map((item) => normalizeHebrewToken(item)).filter(Boolean));
}

function phraseListToCleaned(list) {
  return list.map((p) => cleanPhraseText(p)).filter(Boolean);
}

// ============================================================================
// Domain Signal Dictionaries (all culinary terms in Hebrew/English data)
// ============================================================================

const MEAT_TOKENS = normalizeSet([
  'בשר',
  'בקר',
  'אנטריקוט',
  'אסאדו',
  'סטייק',
  'קבב',
  'כבש',
  'טלה',
  'סינטה',
  'שפונדרה',
  'גולש',
  'בולונז',
  'המבורגר',
  'נקניקיות',
  'נקניקיה',
  'נקניק',
  'מרגז',
  'סלמי',
  'פסטרמה',
  'קורנדביף',
  'כבד',
  'צלעות',
  'בייקון',
  'beef',
  'lamb',
  'steak',
  'meat',
  'pork',
  'bacon',
  'sausage',
  'brisket',
  'veal',
]);

const MEAT_PHRASES = phraseListToCleaned([
  'בשר טחון',
  'פילה בקר',
  'שוק טלה',
  'צלי בקר',
  'כתף בקר',
  'קציצות בשר',
  'קציצות בקר',
  'על האש',
  'ground beef',
]);

const MEAT_FALSE_POSITIVE_PHRASES = phraseListToCleaned([
  'קציצות ירק',
  'קציצות דגים',
  'קציצות עוף',
  'קציצות טופו',
  'קציצות עדשים',
  'המבורגר טבעוני',
  'המבורגר צמחוני',
  'בשר טבעוני',
  'בשר צמחי',
]);

const CHICKEN_TOKENS = normalizeSet([
  'עוף',
  'פרגית',
  'פרגיות',
  'כרעיים',
  'שוקיים',
  'כנפיים',
  'שניצל',
  'שניצלונים',
  'נאגטס',
  'הודו',
  'chicken',
  'turkey',
  'poultry',
  'schnitzel',
]);

const CHICKEN_PHRASES = phraseListToCleaned([
  'חזה עוף',
  'שווארמה עוף',
  'עוף בתנור',
  'קציצות עוף',
  'מרק עוף',
  'chicken breast',
]);

const CHICKEN_FALSE_POSITIVE_PHRASES = phraseListToCleaned([
  'שניצל תירס',
  'שניצל טופו',
  'שניצל כרובית',
  'שניצל סייטן',
  'שניצל צמחוני',
  'שניצל טבעוני',
  'אבקת מרק עוף פרווה',
  'מרק עוף פרווה',
]);

const FISH_TOKENS = normalizeSet([
  'דג',
  'דגים',
  'סלמון',
  'טונה',
  'אמנון',
  'מושט',
  'דניס',
  'לברק',
  'מוסר',
  'בורי',
  'בקלה',
  'מקרל',
  'סרדינים',
  'אנשובי',
  'פורל',
  'חריימה',
  'גפילטע',
  'שרימפס',
  'קלמארי',
  'fish',
  'salmon',
  'tuna',
  'cod',
  'tilapia',
  'seafood',
  'shrimp',
]);

const FISH_PHRASES = phraseListToCleaned([
  'פילה דג',
  'דג מרוקאי',
  'קציצות דגים',
  'פירות ים',
]);

const DAIRY_TOKENS = normalizeSet([
  'חלב',
  'גבינה',
  'גבינות',
  'חמאה',
  'שמנת',
  'יוגורט',
  'קוטג',
  'פרמזן',
  'מוצרלה',
  'ריקוטה',
  'מסקרפונה',
  'לבנה',
  'פטה',
  'בולגרית',
  'צפתית',
  'קשקבל',
  'צהובה',
  'קצפת',
  'שוקו',
  'גלידה',
  'חלומי',
  'צדר',
  'milk',
  'cheese',
  'butter',
  'cream',
  'yogurt',
  'parmesan',
  'mozzarella',
  'ricotta',
  'feta',
]);

const PLANT_DAIRY_PHRASES = phraseListToCleaned([
  'חלב שקדים',
  'חלב סויה',
  'חלב קוקוס',
  'חלב שיבולת שועל',
  'חלב אורז',
  'קרם קוקוס',
  'שמנת צמחית',
  'שמנת קוקוס',
  'שמנת סויה',
  'גבינה טבעונית',
  'גבינה צמחית',
  'חמאת בוטנים',
  'חמאת שקדים',
  'חמאת קשיו',
  'חמאה טבעונית',
  'יוגורט סויה',
  'יוגורט קוקוס',
  'almond milk',
  'soy milk',
  'oat milk',
  'coconut milk',
  'coconut cream',
  'peanut butter',
  'almond butter',
  'vegan cheese',
]);

const EGG_TOKENS = normalizeSet(['ביצה', 'ביצים', 'חלמון', 'חלבון', 'egg', 'eggs']);
const HONEY_TOKENS = normalizeSet(['דבש', 'honey']);

const SWEET_STRONG_TOKENS = normalizeSet([
  'שוקולד',
  'קקאו',
  'וניל',
  'עוגה',
  'עוגיה',
  'עוגיות',
  'מוס',
  'בראוניז',
  'טארט',
  'גלידה',
  'ריבה',
  'מייפל',
  'נוטלה',
  'לוטוס',
  'מרנג',
  'פבלובה',
  'טירמיסו',
  'סופלה',
  'מאפינס',
  'קאפקייקס',
  'בלונדיז',
  'פודינג',
  'קצפת',
  'קינוח',
  'מתוק',
  'פאדג',
  'קרמל',
  'חלבה',
  'מרציפן',
  'שוקולית',
  'סוכריות',
  'chocolate',
  'cocoa',
  'vanilla',
  'cake',
  'cookie',
  'brownie',
  'tart',
  'mousse',
  'dessert',
  'sweet',
  'caramel',
]);

const SWEET_SUPPORT_TOKENS = normalizeSet([
  'סוכר',
  'קמח',
  'חמאה',
  'שמנת',
  'דבש',
  'קינמון',
  'אבקת',
  'תמצית',
  'קרם',
  'מסקרפונה',
  'שוקולד',
  'אפייה',
  'אפיה',
  'פאי',
  'sugar',
  'flour',
  'cream',
  'honey',
  'cinnamon',
]);

const SWEET_PHRASES = phraseListToCleaned([
  'שמנת מתוקה',
  'אבקת אפייה',
  'אבקת אפיה',
  'אבקת סוכר',
  'סוכר חום',
  'תמצית וניל',
  'שוקולד ציפס',
  'שוקולד מריר',
  'שוקולד חלב',
  'שוקולד לבן',
  'כדורי שוקולד',
  'עוגת שוקולד',
  'עוגת גבינה',
  'עוגת תפוזים',
  'עוגת גזר',
  'עוגת דבש',
  'sweet pastry',
  'baking powder',
  'heavy cream',
]);

const DESSERT_CATEGORY_TOKENS = normalizeSet([
  'קינוח',
  'קינוחים',
  'מתוק',
  'מתוקים',
  'עוגות',
  'עוגה',
  'עוגיות',
  'dessert',
  'desserts',
  'sweet',
  'sweets',
]);

const VEGETABLE_AND_LIGHT_TOKENS = normalizeSet([
  'עגבניה',
  'מלפפון',
  'חסה',
  'תרד',
  'קייל',
  'ברוקולי',
  'כרובית',
  'קישוא',
  'גזר',
  'פלפל',
  'אבוקדו',
  'סלרי',
  'כרוב',
  'שעועית',
  'אספרגוס',
  'עדשה',
  'חומוס',
  'קינואה',
  'כוסמת',
  'שיבולת',
  'סלט',
  'ירק',
  'צנונית',
  'סלק',
  'דלעת',
  'אפונה',
  'אדממה',
  'נבטים',
  'פטרוזיליה',
  'כוסברה',
  'רוקט',
  'ארוגולה',
  'חציל',
  'פטריה',
  'salad',
  'spinach',
  'broccoli',
  'quinoa',
  'avocado',
  'cucumber',
  'tomato',
  'lentil',
  'kale',
]);

const LEAN_PROTEIN_TOKENS = normalizeSet([
  'טופו',
  'סלמון',
  'טונה',
  'דג',
  'ביצה',
  'יוגורט',
  'קוטג',
  'עדשה',
  'חומוס',
  'קינואה',
  'אדממה',
  'tofu',
  'salmon',
  'tuna',
  'yogurt',
  'cottage',
]);

const HEALTHY_BLOCKER_PHRASES = phraseListToCleaned([
  'טיגון עמוק',
  'שמן עמוק',
  'שמנת מתוקה',
  'שמנת לבישול',
  'בצק עלים',
  'עוגת שוקולד',
  'כדורי שוקולד',
  'deep fried',
  'deep fry',
  'heavy cream',
]);

const HEALTHY_BLOCKER_TOKENS = normalizeSet([
  'בראוניז',
  'נוטלה',
  'קצפת',
  'בורקס',
  'מלוואח',
  'סופגניה',
  'קרואסון',
  'גלידה',
  'מוס',
  'עוגה',
  'עוגיה',
  'ציפס',
  'מיונז',
  'brownie',
  'nutella',
  'donut',
  'croissant',
]);

const PASTA_TOKENS = normalizeSet([
  'פסטה',
  'ספגטי',
  'פנה',
  'פטוציני',
  'לינגוויני',
  'טליאטלה',
  'ריגטוני',
  'פוזילי',
  'מקרוני',
  'לזניה',
  'רביולי',
  'ניוקי',
  'טורטליני',
  'אורזו',
  'נודלס',
  'אטריות',
  'ראמן',
  'pasta',
  'spaghetti',
  'penne',
  'fettuccine',
  'lasagna',
  'ravioli',
  'gnocchi',
  'noodle',
  'ramen',
]);

const SALAD_DRESSING_TOKENS = normalizeSet([
  'לימון',
  'חומץ',
  'טחינה',
  'ויניגרט',
  'זית',
  'בלסמי',
  'סומאק',
  'נענע',
  'dressing',
  'vinaigrette',
  'lemon',
  'vinegar',
]);

const SOUP_TOKENS = normalizeSet([
  'מרק',
  'ציר',
  'קדירה',
  'מינסטרונה',
  'חרירה',
  'גולש',
  'חמין',
  'ראמן',
  'soup',
  'broth',
  'stew',
  'ramen',
]);

const BAKING_TOKENS = normalizeSet([
  'שמרים',
  'לחם',
  'חלה',
  'פוקאצה',
  'פיצה',
  'בורקס',
  'מאפה',
  'בצק',
  'לחמניה',
  'בייגל',
  'פיתה',
  'גבטה',
  'קרואסון',
  'רוגלך',
  'באבקה',
  'סופגניה',
  'אפייה',
  'אפיה',
  'yeast',
  'bread',
  'challah',
  'focaccia',
  'dough',
  'pastry',
  'baking',
]);

const SHABBAT_TOKENS = normalizeSet([
  'חלה',
  'חמין',
  'טשולנט',
  'צלי',
  'אסאדו',
  'חריימה',
  'גפילטע',
  'קובה',
  'ממולאים',
  'קוסקוס',
  'מפרום',
  'שבת',
  'שישי',
  'חג',
  'חגיגי',
  'אירוח',
  'challah',
  'cholent',
  'roast',
  'shabbat',
  'festive',
]);

const SHABBAT_PHRASES = phraseListToCleaned([
  'דג מרוקאי',
  'עוף בתנור',
  'שוק טלה',
  'ארוחת שישי',
  'ארוחות שישי',
  'עוגת דבש',
  'צלי בקר',
  'אורז חגיגי',
]);

const KIDS_TOKENS = normalizeSet([
  'פנקייק',
  'שניצל',
  'שניצלונים',
  'נאגטס',
  'פיצה',
  'קציצה',
  'טוסט',
  'לביבה',
  'וופל',
  'מאפינס',
  'פירה',
  'תירס',
  'בולונז',
  'נקניקיה',
  'פסטה',
  'ספגטי',
  'pancake',
  'pizza',
  'nugget',
  'schnitzel',
  'meatball',
  'waffle',
  'toast',
]);

const KIDS_PHRASES = phraseListToCleaned([
  'מק אנד ציז',
  'כדורי שוקולד',
  'עוגת שוקולד',
  'פסטה ברוטב עגבניות',
  'פסטה עגבניות',
  'שניצל תירס',
  'mac and cheese',
]);

// ============================================================================
// Recipe Profile Extraction
// ============================================================================

function getRecipeTimeMinutes(recipe) {
  if (!recipe || typeof recipe !== 'object') return null;
  const direct = Number(recipe.totalTimeMinutes);
  if (Number.isFinite(direct) && direct > 0) return Math.round(direct);

  const prep = Number(recipe.prepTimeMinutes ?? recipe.prepTime ?? 0);
  const cook = Number(recipe.cookTimeMinutes ?? recipe.cookTime ?? 0);
  const combined =
    (Number.isFinite(prep) && prep > 0 ? prep : 0) +
    (Number.isFinite(cook) && cook > 0 ? cook : 0);
  if (combined > 0) return Math.round(combined);

  const fallbackTotal = Number(recipe.totalTime);
  if (Number.isFinite(fallbackTotal) && fallbackTotal > 0) {
    return Math.round(fallbackTotal);
  }
  return null;
}

function getIngredientStrings(recipe) {
  if (!recipe || !Array.isArray(recipe.ingredients)) return [];
  const out = [];
  for (let i = 0; i < recipe.ingredients.length; i++) {
    const ing = recipe.ingredients[i];
    if (typeof ing === 'string') {
      if (ing.trim()) out.push(ing.trim());
    } else if (ing && typeof ing === 'object') {
      const str = ing.name || ing.item || ing.text || ing.raw || '';
      if (typeof str === 'string' && str.trim()) out.push(str.trim());
    }
  }
  return out;
}

function getTagStrings(recipe) {
  const out = [];
  if (recipe?.category && typeof recipe.category === 'string') {
    out.push(recipe.category);
  }
  if (Array.isArray(recipe?.tags)) {
    for (let i = 0; i < recipe.tags.length; i++) {
      const t = recipe.tags[i];
      if (typeof t === 'string' && t.trim()) out.push(t.trim());
    }
  }
  return out;
}

function containsAnyPhrase(haystack, phrases) {
  for (let i = 0; i < phrases.length; i++) {
    if (haystack.includes(phrases[i])) return true;
  }
  return false;
}

function stripPhrasesFromText(text, phrases) {
  let result = text;
  for (let i = 0; i < phrases.length; i++) {
    if (result.includes(phrases[i])) {
      result = result.split(phrases[i]).join(' ');
    }
  }
  return result;
}

function intersectTokens(tokenSet, dictSet) {
  const matched = [];
  for (const tok of tokenSet) {
    if (dictSet.has(tok)) matched.push(tok);
  }
  return matched;
}

/**
 * Extracts normalized tokens from a recipe (useful for similarity and movedOutSignals).
 */
export function extractRecipeTokens(recipe) {
  const profile = buildRecipeProfile(recipe);
  return Array.from(profile.similarityTokens);
}

function buildRecipeProfile(recipe) {
  const title = typeof recipe?.title === 'string' ? recipe.title : (typeof recipe?.name === 'string' ? recipe.name : '');
  const description = typeof recipe?.description === 'string' ? recipe.description : '';
  const ingredientStrings = getIngredientStrings(recipe);
  const tagStrings = getTagStrings(recipe);

  const titleClean = cleanPhraseText(title);
  const ingredientsClean = ingredientStrings.map((s) => cleanPhraseText(s)).join(' | ');
  const tagsClean = tagStrings.map((s) => cleanPhraseText(s)).join(' | ');
  const fullClean = `${titleClean} | ${ingredientsClean} | ${tagsClean} | ${cleanPhraseText(description)}`;

  const titleTokenObjs = tokenizeText(title, { keepStopWords: false });
  const ingTokenObjs = [];
  let realIngredientCount = 0;
  for (let i = 0; i < ingredientStrings.length; i++) {
    const objs = tokenizeText(ingredientStrings[i], { keepStopWords: false });
    if (objs.length > 0) realIngredientCount += 1;
    for (let j = 0; j < objs.length; j++) ingTokenObjs.push(objs[j]);
  }
  const tagTokenObjs = tokenizeText(tagStrings.join(' '), { keepStopWords: false });

  // Also keep a full token set (including staples) for dietary/rule checks
  const allRuleTokenObjs = tokenizeText(
    `${title} ${ingredientStrings.join(' ')} ${tagStrings.join(' ')}`,
    { keepStopWords: true }
  );

  const displayByNorm = new Map();
  const titleTokens = new Set();
  const ingredientTokens = new Set();
  const tagTokens = new Set();
  const similarityTokens = new Set();
  const allRuleTokens = new Set();

  for (const obj of titleTokenObjs) {
    titleTokens.add(obj.norm);
    similarityTokens.add(obj.norm);
    if (!displayByNorm.has(obj.norm)) displayByNorm.set(obj.norm, obj.display);
  }
  for (const obj of ingTokenObjs) {
    ingredientTokens.add(obj.norm);
    similarityTokens.add(obj.norm);
    if (!displayByNorm.has(obj.norm)) displayByNorm.set(obj.norm, obj.display);
  }
  for (const obj of tagTokenObjs) {
    tagTokens.add(obj.norm);
    similarityTokens.add(obj.norm);
    if (!displayByNorm.has(obj.norm)) displayByNorm.set(obj.norm, obj.display);
  }
  for (const obj of allRuleTokenObjs) {
    allRuleTokens.add(obj.norm);
    if (!displayByNorm.has(obj.norm)) displayByNorm.set(obj.norm, obj.display);
  }

  // Strip known false-positive phrases before checking dietary/animal blockers
  const meatCheckedClean = stripPhrasesFromText(fullClean, MEAT_FALSE_POSITIVE_PHRASES);
  const meatCheckedTokens = new Set(
    tokenizeText(meatCheckedClean, { keepStopWords: true }).map((o) => o.norm)
  );
  const hasMeat =
    containsAnyPhrase(meatCheckedClean, MEAT_PHRASES) ||
    intersectTokens(meatCheckedTokens, MEAT_TOKENS).length > 0;

  const chickenCheckedClean = stripPhrasesFromText(fullClean, CHICKEN_FALSE_POSITIVE_PHRASES);
  const chickenCheckedTokens = new Set(
    tokenizeText(chickenCheckedClean, { keepStopWords: true }).map((o) => o.norm)
  );
  const hasChicken =
    containsAnyPhrase(chickenCheckedClean, CHICKEN_PHRASES) ||
    intersectTokens(chickenCheckedTokens, CHICKEN_TOKENS).length > 0;

  const hasFish =
    containsAnyPhrase(fullClean, FISH_PHRASES) ||
    intersectTokens(allRuleTokens, FISH_TOKENS).length > 0;

  // Strip plant-based dairy alternatives before checking dairy
  const dairyCheckedClean = stripPhrasesFromText(fullClean, PLANT_DAIRY_PHRASES);
  const dairyCheckedTokens = new Set(
    tokenizeText(dairyCheckedClean, { keepStopWords: true }).map((o) => o.norm)
  );
  const hasDairy = intersectTokens(dairyCheckedTokens, DAIRY_TOKENS).length > 0;

  const hasEggs = intersectTokens(allRuleTokens, EGG_TOKENS).length > 0;
  const hasHoney = intersectTokens(allRuleTokens, HONEY_TOKENS).length > 0;

  // Sweet / dessert signals
  const sweetStrongMatches = intersectTokens(allRuleTokens, SWEET_STRONG_TOKENS);
  const sweetSupportMatches = intersectTokens(allRuleTokens, SWEET_SUPPORT_TOKENS);
  const hasSweetPhrase = containsAnyPhrase(fullClean, SWEET_PHRASES);
  const hasDessertCategory =
    intersectTokens(tagTokens, DESSERT_CATEGORY_TOKENS).length > 0 ||
    intersectTokens(titleTokens, DESSERT_CATEGORY_TOKENS).length > 0;
  const hasFlourAndSugar =
    allRuleTokens.has(normalizeHebrewToken('קמח')) &&
    allRuleTokens.has(normalizeHebrewToken('סוכר'));
  const isSavoryProtein = hasMeat || hasChicken || hasFish;

  const totalTimeMinutes = getRecipeTimeMinutes(recipe);

  return {
    id: recipe?.id || '',
    title,
    titleClean,
    ingredientsClean,
    tagsClean,
    fullClean,
    titleTokens,
    ingredientTokens,
    tagTokens,
    similarityTokens,
    allRuleTokens,
    displayByNorm,
    realIngredientCount,
    totalTimeMinutes,
    hasMeat,
    hasChicken,
    hasFish,
    hasDairy,
    hasEggs,
    hasHoney,
    isSavoryProtein,
    sweetStrongMatches,
    sweetSupportMatches,
    hasSweetPhrase,
    hasDessertCategory,
    hasFlourAndSugar,
  };
}

// ============================================================================
// Group Keyword Rules Dictionary (Editable)
// ============================================================================

function parseQuickMaxMinutes(groupText) {
  const cleaned = cleanPhraseText(groupText);
  const numMatch = cleaned.match(
    /(\d+)\s*(?:דקות|דק|min|mins|minute|minutes)\b/
  );
  if (numMatch) {
    const val = Number(numMatch[1]);
    if (Number.isFinite(val) && val >= 3 && val <= 180) return val;
  }
  if (cleaned.includes('חצי שעה') || cleaned.includes('half hour')) return 30;
  if (cleaned.includes('רבע שעה')) return 15;
  return SUGGESTION_CONFIG.defaultQuickMaxMinutes;
}

function formatHebrewPairReason(prefix, tokens, displayByNorm, fallback) {
  const labels = [];
  for (let i = 0; i < tokens.length && labels.length < 2; i++) {
    const label = displayByNorm.get(tokens[i]);
    if (label && !labels.includes(label)) labels.push(label);
  }
  if (labels.length === 2) {
    return `${prefix} ${labels[0]} ו${labels[1]}`;
  }
  if (labels.length === 1) {
    return `${prefix} ${labels[0]}`;
  }
  return fallback;
}

const DESSERT_INGREDIENT_REASON_TOKENS = normalizeSet([
  'שוקולד',
  'קקאו',
  'וניל',
  'קמח',
  'סוכר',
  'שמנת',
  'דבש',
  'מייפל',
  'נוטלה',
  'לוטוס',
  'ריבה',
  'קרם',
  'חמאה',
  'קינמון',
  'מסקרפונה',
  'קרמל',
  'חלבה',
  'קצפת',
]);

export const GROUP_KEYWORD_RULES = {
  dessert: {
    id: 'dessert',
    keywords: [
      'קינוח',
      'קינוחים',
      'מתוק',
      'מתוקים',
      'עוגות',
      'עוגה',
      'עוגיות',
      'מאפים מתוקים',
      'dessert',
      'desserts',
      'sweet',
    ],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      if (profile.isSavoryProtein) return { score: 0, reason: '' };

      let signalCount = profile.sweetStrongMatches.length;
      if (profile.hasFlourAndSugar) signalCount += 2;
      if (profile.hasSweetPhrase) signalCount += 1;
      if (
        profile.sweetSupportMatches.length >= 2 &&
        (profile.sweetStrongMatches.length >= 1 || profile.hasFlourAndSugar)
      ) {
        signalCount += 1;
      }

      if (!profile.hasDessertCategory && signalCount < 2) {
        return { score: 0, reason: '' };
      }

      const score = Math.min(
        0.96,
        (profile.hasDessertCategory ? 0.52 : 0.32) + Math.min(signalCount, 4) * 0.14
      );

      // Prefer concrete sweet ingredients (e.g. שוקולד, קמח, וניל) over dish nouns like עוגת
      const reasonTokens = [
        ...profile.sweetStrongMatches.filter((t) => DESSERT_INGREDIENT_REASON_TOKENS.has(t)),
        ...profile.sweetSupportMatches.filter((t) => DESSERT_INGREDIENT_REASON_TOKENS.has(t)),
      ];
      const reason = formatHebrewPairReason(
        'כי יש בו',
        reasonTokens,
        profile.displayByNorm,
        'כי זה קינוח מתוק'
      );
      return { score, reason };
    },
  },

  quick: {
    id: 'quick',
    keywords: [
      'מהיר',
      'מהירות',
      'יום עמוס',
      'דקות',
      'חצי שעה',
      'זריז',
      'זריזים',
      'זריזות',
      'ציק צאק',
      'quick',
      'fast',
      'express',
    ],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile, groupMeta) {
      const maxMinutes = groupMeta.quickMaxMinutes || SUGGESTION_CONFIG.defaultQuickMaxMinutes;
      const time = profile.totalTimeMinutes;
      if (!time || time <= 0 || time > maxMinutes) {
        return { score: 0, reason: '' };
      }
      const ratio = time / maxMinutes;
      const score = Math.min(0.95, Math.max(0.76, 0.95 - ratio * 0.17));
      return {
        score,
        reason: `כי זמן ההכנה ${time} דקות`,
      };
    },
  },

  healthy: {
    id: 'healthy',
    keywords: [
      'בריא',
      'בריאות',
      'דיאט',
      'דיאטטי',
      'קל',
      'קליל',
      'קלילים',
      'פיטנס',
      'healthy',
      'light',
      'fitness',
    ],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      // Reject clearly heavy / dessert / deep-fried recipes
      if (
        containsAnyPhrase(profile.fullClean, HEALTHY_BLOCKER_PHRASES) ||
        intersectTokens(profile.allRuleTokens, HEALTHY_BLOCKER_TOKENS).length > 0 ||
        (profile.hasDessertCategory && !profile.tagTokens.has(normalizeHebrewToken('בריא')))
      ) {
        return { score: 0, reason: '' };
      }
      if (profile.hasFlourAndSugar && profile.sweetStrongMatches.length >= 1) {
        return { score: 0, reason: '' };
      }
      if (profile.hasMeat && !profile.tagTokens.has(normalizeHebrewToken('בריא'))) {
        return { score: 0, reason: '' };
      }

      const vegMatches = intersectTokens(profile.allRuleTokens, VEGETABLE_AND_LIGHT_TOKENS);
      const leanMatches = intersectTokens(profile.allRuleTokens, LEAN_PROTEIN_TOKENS);
      const hasChickenBreast = profile.fullClean.includes('חזה עוף');
      const hasHealthyTag =
        profile.tagTokens.has(normalizeHebrewToken('בריא')) ||
        profile.tagTokens.has(normalizeHebrewToken('דיאט')) ||
        profile.tagTokens.has(normalizeHebrewToken('פיטנס'));

      const totalPositive =
        vegMatches.length + leanMatches.length + (hasChickenBreast ? 1 : 0);

      if (!hasHealthyTag && totalPositive < 2) {
        return { score: 0, reason: '' };
      }

      const score = Math.min(
        0.92,
        0.48 + Math.min(totalPositive, 4) * 0.1 + (hasHealthyTag ? 0.14 : 0)
      );
      const reason =
        vegMatches.length >= 2 || vegMatches.length >= leanMatches.length
          ? 'כי הוא עשיר בירקות וקליל'
          : 'כי הוא עשיר בחלבון וקליל';
      return { score, reason };
    },
  },

  vegetarian: {
    id: 'vegetarian',
    keywords: ['צמחוני', 'צמחונית', 'צמחוניים', 'ללא בשר', 'vegetarian', 'veggie'],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      if (profile.hasMeat || profile.hasChicken || profile.hasFish) {
        return { score: 0, reason: '' };
      }
      if (profile.realIngredientCount < 2) {
        return { score: 0, reason: '' };
      }
      const isPureDessert =
        profile.hasDessertCategory ||
        (profile.sweetStrongMatches.length >= 2 &&
          intersectTokens(profile.allRuleTokens, VEGETABLE_AND_LIGHT_TOKENS).length === 0);
      const hasVegTag = profile.tagTokens.has(normalizeHebrewToken('צמחוני'));

      if (isPureDessert && !hasVegTag) {
        return { score: 0, reason: '' };
      }
      const score = hasVegTag ? 0.92 : 0.82;
      return { score, reason: 'כי אין בו בשר או דגים' };
    },
  },

  vegan: {
    id: 'vegan',
    keywords: ['טבעוני', 'טבעונית', 'טבעוניים', 'vegan', 'plant based'],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      if (
        profile.hasMeat ||
        profile.hasChicken ||
        profile.hasFish ||
        profile.hasDairy ||
        profile.hasEggs ||
        profile.hasHoney
      ) {
        return { score: 0, reason: '' };
      }
      if (profile.realIngredientCount < 2) {
        return { score: 0, reason: '' };
      }
      const hasVeganTag = profile.tagTokens.has(normalizeHebrewToken('טבעוני'));
      const score = hasVeganTag ? 0.95 : 0.85;
      return { score, reason: 'כי הוא 100% טבעוני' };
    },
  },

  meat: {
    id: 'meat',
    keywords: ['בשרי', 'בשר', 'על האש', 'מנגל', 'גריל', 'meat', 'beef', 'bbq'],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      if (!profile.hasMeat) return { score: 0, reason: '' };
      const titleHit =
        intersectTokens(profile.titleTokens, MEAT_TOKENS).length > 0 ||
        containsAnyPhrase(profile.titleClean, MEAT_PHRASES);
      const score = titleHit ? 0.92 : 0.82;
      return { score, reason: 'כי הוא מתכון בשרי' };
    },
  },

  chicken: {
    id: 'chicken',
    keywords: ['עוף', 'עופות', 'פרגיות', 'פרגית', 'שניצל', 'שניצלים', 'chicken'],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      if (!profile.hasChicken) return { score: 0, reason: '' };
      const titleHit =
        intersectTokens(profile.titleTokens, CHICKEN_TOKENS).length > 0 ||
        containsAnyPhrase(profile.titleClean, CHICKEN_PHRASES);
      const score = titleHit ? 0.93 : 0.83;
      return { score, reason: 'כי הוא מבוסס על עוף' };
    },
  },

  fish: {
    id: 'fish',
    keywords: ['דגים', 'דג', 'סלמון', 'טונה', 'פירות ים', 'fish', 'seafood', 'salmon'],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      if (!profile.hasFish) return { score: 0, reason: '' };
      const titleHit =
        intersectTokens(profile.titleTokens, FISH_TOKENS).length > 0 ||
        containsAnyPhrase(profile.titleClean, FISH_PHRASES);
      const score = titleHit ? 0.93 : 0.83;
      return { score, reason: 'כי הוא מתכון דגים' };
    },
  },

  pasta: {
    id: 'pasta',
    keywords: ['פסטה', 'פסטות', 'איטלקי', 'איטלקית', 'נודלס', 'אטריות', 'pasta', 'italian', 'noodles'],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      const matches = intersectTokens(profile.allRuleTokens, PASTA_TOKENS);
      if (matches.length === 0) return { score: 0, reason: '' };
      const titleHit = intersectTokens(profile.titleTokens, PASTA_TOKENS).length > 0;
      const score = titleHit ? 0.93 : 0.8;
      return { score, reason: 'כי הוא מתכון פסטה' };
    },
  },

  salads: {
    id: 'salads',
    keywords: ['סלטים', 'סלט', 'salad', 'salads'],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      const saladTok = normalizeHebrewToken('סלט');
      const explicitSalad =
        profile.titleTokens.has(saladTok) || profile.tagTokens.has(saladTok);
      if (explicitSalad) {
        return { score: 0.94, reason: 'כי הוא סלט רענן' };
      }
      // Reject soups or desserts
      if (
        intersectTokens(profile.titleTokens, SOUP_TOKENS).length > 0 ||
        profile.hasDessertCategory
      ) {
        return { score: 0, reason: '' };
      }
      const vegCount = intersectTokens(profile.allRuleTokens, VEGETABLE_AND_LIGHT_TOKENS).length;
      const dressingCount = intersectTokens(profile.allRuleTokens, SALAD_DRESSING_TOKENS).length;
      if (vegCount >= 3 && dressingCount >= 1 && !profile.hasMeat && !profile.hasChicken) {
        return { score: 0.78, reason: 'כי הוא סלט רענן' };
      }
      return { score: 0, reason: '' };
    },
  },

  soups: {
    id: 'soups',
    keywords: ['מרקים', 'מרק', 'חורף', 'קדירה', 'soup', 'soups', 'stew'],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      const matches = intersectTokens(profile.allRuleTokens, SOUP_TOKENS);
      if (matches.length === 0) return { score: 0, reason: '' };
      const titleHit = intersectTokens(profile.titleTokens, SOUP_TOKENS).length > 0;
      const score = titleHit ? 0.94 : 0.78;
      return { score, reason: 'כי הוא מרק מחמם' };
    },
  },

  baking: {
    id: 'baking',
    keywords: ['אפייה', 'אפיה', 'לחם', 'לחמים', 'מאפים', 'מאפה', 'שמרים', 'baking', 'bread', 'pastry'],
    hardConstraint: true,
    allowSimilarityFallback: false,
    evaluate(profile) {
      const matches = intersectTokens(profile.allRuleTokens, BAKING_TOKENS);
      const hasBakingCombo =
        profile.allRuleTokens.has(normalizeHebrewToken('קמח')) &&
        containsAnyPhrase(profile.fullClean, ['אבקת אפייה', 'אבקת אפיה', 'שמרים']);
      if (matches.length === 0 && !hasBakingCombo) return { score: 0, reason: '' };
      const titleHit = intersectTokens(profile.titleTokens, BAKING_TOKENS).length > 0;
      const score = titleHit ? 0.91 : matches.length >= 2 || hasBakingCombo ? 0.8 : 0.68;
      return { score, reason: 'כי הוא מתכון אפייה' };
    },
  },

  shabbat: {
    id: 'shabbat',
    keywords: ['שבת', 'שישי', 'ארוחות שישי', 'ארוחת שישי', 'חגים', 'חג', 'חגיגי', 'אירוח', 'shabbat', 'holiday'],
    hardConstraint: false,
    allowSimilarityFallback: true,
    evaluate(profile) {
      const matches = intersectTokens(profile.allRuleTokens, SHABBAT_TOKENS);
      const phraseHit = containsAnyPhrase(profile.fullClean, SHABBAT_PHRASES);
      if (matches.length > 0 || phraseHit) {
        const score = Math.min(0.9, 0.72 + Math.min(matches.length, 3) * 0.06 + (phraseHit ? 0.08 : 0));
        return { score, reason: 'כי הוא מתאים לארוחת שישי וחג' };
      }
      // Festive / substantial main dishes (long-cooked meat, chicken, or fish)
      if (
        (profile.hasMeat || profile.hasChicken || profile.hasFish) &&
        profile.totalTimeMinutes &&
        profile.totalTimeMinutes >= 45
      ) {
        return { score: 0.68, reason: 'כי הוא מנה עיקרית חגיגית לשישי' };
      }
      return { score: 0, reason: '' };
    },
  },

  kids: {
    id: 'kids',
    keywords: ['ילדים', 'לילדים', 'לכל המשפחה', 'משפחתי', 'קטנטנים', 'kids', 'family friendly'],
    hardConstraint: false,
    allowSimilarityFallback: true,
    evaluate(profile) {
      const matches = intersectTokens(profile.allRuleTokens, KIDS_TOKENS);
      const phraseHit = containsAnyPhrase(profile.fullClean, KIDS_PHRASES);
      if (matches.length === 0 && !phraseHit) return { score: 0, reason: '' };
      const titleHit =
        intersectTokens(profile.titleTokens, KIDS_TOKENS).length > 0 ||
        containsAnyPhrase(profile.titleClean, KIDS_PHRASES);
      const score = titleHit ? 0.85 : 0.7;
      return { score, reason: 'כי זה מתכון שילדים אוהבים' };
    },
  },
};

// ============================================================================
// Group Analysis, Similarity & Time Proximity
// ============================================================================

function matchGroupKeywordRules(group) {
  const rawText = `${group?.name || ''} ${group?.subtitle || ''}`;
  const cleanedText = cleanPhraseText(rawText);
  const groupTokens = new Set(
    tokenizeText(rawText, { keepStopWords: true }).map((o) => o.norm)
  );
  const matchedRules = [];

  for (const rule of Object.values(GROUP_KEYWORD_RULES)) {
    let matched = false;
    for (let i = 0; i < rule.keywords.length; i++) {
      const kw = rule.keywords[i];
      const cleanedKw = cleanPhraseText(kw);
      if (!cleanedKw) continue;
      if (cleanedKw.includes(' ')) {
        if (cleanedText.includes(cleanedKw)) {
          matched = true;
          break;
        }
      } else {
        const normKw = normalizeHebrewToken(cleanedKw);
        if (
          groupTokens.has(normKw) ||
          cleanedText.split(' ').includes(cleanedKw)
        ) {
          matched = true;
          break;
        }
      }
    }
    if (matched) matchedRules.push(rule);
  }

  // Exclude meat/chicken/fish rules when the group explicitly declares vegetarian/vegan or "ללא בשר" / "בלי בשר"
  const isNegatedMeatGroup =
    matchedRules.some((r) => r.id === 'vegetarian' || r.id === 'vegan') ||
    cleanedText.includes('ללא בשר') ||
    cleanedText.includes('בלי בשר');
  const finalRules = isNegatedMeatGroup
    ? matchedRules.filter((r) => r.id !== 'meat' && r.id !== 'chicken' && r.id !== 'fish')
    : matchedRules;

  return {
    rules: finalRules,
    quickMaxMinutes: parseQuickMaxMinutes(rawText),
  };
}

function computeMedian(numbers) {
  if (!numbers || numbers.length === 0) return null;
  const sorted = numbers.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function jaccardSimilarity(setA, setB) {
  if (!setA.size || !setB.size) return { score: 0, shared: [] };
  const [smaller, larger] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  const shared = [];
  for (const tok of smaller) {
    if (larger.has(tok)) shared.push(tok);
  }
  if (shared.length === 0) return { score: 0, shared };
  const unionSize = setA.size + setB.size - shared.length;
  return { score: shared.length / unionSize, shared };
}

function computeGroupSimilarity(recipeProfile, groupMemberProfiles) {
  if (!groupMemberProfiles || groupMemberProfiles.length === 0) {
    return { score: 0, rawScore: 0, sharedTokens: [] };
  }
  if (recipeProfile.similarityTokens.size === 0) {
    return { score: 0, rawScore: 0, sharedTokens: [] };
  }

  const perRecipeScores = [];
  const sharedCounts = new Map();

  for (let i = 0; i < groupMemberProfiles.length; i++) {
    const member = groupMemberProfiles[i];
    if (member.id && recipeProfile.id && member.id === recipeProfile.id) continue;
    const { score, shared } = jaccardSimilarity(
      recipeProfile.similarityTokens,
      member.similarityTokens
    );
    perRecipeScores.push(score);
    for (let j = 0; j < shared.length; j++) {
      const tok = shared[j];
      sharedCounts.set(tok, (sharedCounts.get(tok) || 0) + 1);
    }
  }

  if (perRecipeScores.length === 0) {
    return { score: 0, rawScore: 0, sharedTokens: [] };
  }

  perRecipeScores.sort((a, b) => b - a);
  const topK = perRecipeScores.slice(0, Math.min(3, perRecipeScores.length));
  const topMean = topK.reduce((sum, v) => sum + v, 0) / topK.length;

  // Calibrate Jaccard into [0, 1] since typical related recipes share 20-55% of tokens
  const calibrated = topMean < 0.08 ? 0 : Math.min(1, topMean * 1.9);

  const sharedTokens = Array.from(sharedCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([tok]) => tok);

  return { score: calibrated, rawScore: topMean, sharedTokens };
}

function computeTimeProximity(recipeTime, groupMedianTime) {
  if (!recipeTime || !groupMedianTime || recipeTime <= 0 || groupMedianTime <= 0) {
    return null;
  }
  const diff = Math.abs(recipeTime - groupMedianTime);
  const scale = Math.max(15, groupMedianTime * 0.5);
  return Math.max(0, Math.min(1, 1 - diff / (scale * 2)));
}

function normalizeDismissedPairs(dismissedPairs) {
  const set = new Set();
  if (!dismissedPairs) return set;
  if (dismissedPairs instanceof Set) {
    for (const k of dismissedPairs) set.add(String(k));
  } else if (Array.isArray(dismissedPairs)) {
    for (let i = 0; i < dismissedPairs.length; i++) set.add(String(dismissedPairs[i]));
  } else if (typeof dismissedPairs === 'object') {
    for (const [k, v] of Object.entries(dismissedPairs)) {
      if (v) set.add(String(k));
    }
  }
  return set;
}

function getMovedOutTokenSet(movedOutSignals, groupId) {
  if (!movedOutSignals || !groupId) return null;
  const raw = movedOutSignals[groupId];
  if (!raw) return null;
  const set = new Set();
  const iter = raw instanceof Set ? raw : Array.isArray(raw) ? raw : [];
  for (const tok of iter) {
    const norm = normalizeHebrewToken(tok);
    if (norm) set.add(norm);
  }
  return set.size > 0 ? set : null;
}

function getAssignedGroupIds(recipe, groups, context) {
  const assigned = new Set();
  if (context?.alreadyAssignedGroupIds) {
    const iter =
      context.alreadyAssignedGroupIds instanceof Set
        ? context.alreadyAssignedGroupIds
        : Array.isArray(context.alreadyAssignedGroupIds)
        ? context.alreadyAssignedGroupIds
        : [];
    for (const id of iter) assigned.add(id);
  }
  if (Array.isArray(recipe?.collectionIds)) {
    for (const id of recipe.collectionIds) assigned.add(id);
  }
  if (Array.isArray(recipe?.groupIds)) {
    for (const id of recipe.groupIds) assigned.add(id);
  }
  if (recipe?.id && Array.isArray(groups)) {
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (!g || !g.id) continue;
      if (Array.isArray(g.recipeIds) && g.recipeIds.includes(recipe.id)) {
        assigned.add(g.id);
      } else if (
        Array.isArray(g._recipes) &&
        g._recipes.some((r) => r && r.id === recipe.id)
      ) {
        assigned.add(g.id);
      }
    }
  }
  return assigned;
}

function buildGroupContext(group, allRecipesById, profileGetter) {
  const ruleMeta = matchGroupKeywordRules(group);
  const memberProfiles = [];
  const memberTimes = [];

  if (Array.isArray(group._recipes) && group._recipes.length > 0) {
    for (let i = 0; i < group._recipes.length; i++) {
      const p = profileGetter(group._recipes[i]);
      if (!p) continue;
      memberProfiles.push(p);
      if (p.totalTimeMinutes && p.totalTimeMinutes > 0) {
        memberTimes.push(p.totalTimeMinutes);
      }
    }
  } else if (Array.isArray(group.recipeIds) && group.recipeIds.length > 0) {
    for (let i = 0; i < group.recipeIds.length; i++) {
      const rec = allRecipesById.get(group.recipeIds[i]);
      if (!rec) continue;
      const p = profileGetter(rec);
      if (!p) continue;
      memberProfiles.push(p);
      if (p.totalTimeMinutes && p.totalTimeMinutes > 0) {
        memberTimes.push(p.totalTimeMinutes);
      }
    }
  }

  return {
    group,
    ruleMeta,
    memberProfiles,
    medianTime: computeMedian(memberTimes),
  };
}

function scoreRecipeForGroup(recipeProfile, groupCtx, movedOutSignals) {
  const { group, ruleMeta, memberProfiles, medianTime } = groupCtx;
  const hasRules = ruleMeta.rules.length > 0;
  const hasMembers = memberProfiles.length > 0;

  // Signal 1: Keyword rules
  let bestRuleScore = 0;
  let bestRuleReason = '';
  let anyHardRuleFailed = false;
  let allRulesAllowFallback = true;

  if (hasRules) {
    for (let i = 0; i < ruleMeta.rules.length; i++) {
      const rule = ruleMeta.rules[i];
      const res = rule.evaluate(recipeProfile, ruleMeta);
      if (!rule.allowSimilarityFallback) {
        allRulesAllowFallback = false;
      }
      if (res.score > bestRuleScore) {
        bestRuleScore = res.score;
        bestRuleReason = res.reason;
      }
      if (rule.hardConstraint && res.score === 0) {
        anyHardRuleFailed = true;
      }
    }
  }

  // If a hard constraint rule matched the group name/subtitle (e.g. "15 דקות", "טבעוני")
  // and the recipe failed it (e.g. 45 min recipe, or contains dairy), never suggest this group!
  if (hasRules && anyHardRuleFailed && bestRuleScore === 0) {
    return null;
  }

  // Signal 2: Jaccard ingredient + title similarity
  const simResult = hasMembers
    ? computeGroupSimilarity(recipeProfile, memberProfiles)
    : { score: 0, rawScore: 0, sharedTokens: [] };

  // Signal 3: Prep-time proximity to group's median time
  const timeProx = hasMembers
    ? computeTimeProximity(recipeProfile.totalTimeMinutes, medianTime)
    : null;

  let finalScore = 0;

  if (hasRules && bestRuleScore > 0) {
    // Weighted combination across available signals
    let activeWeight = SUGGESTION_CONFIG.ruleWeight;
    let weightedSum = SUGGESTION_CONFIG.ruleWeight * bestRuleScore;

    if (hasMembers) {
      activeWeight += SUGGESTION_CONFIG.similarityWeight;
      weightedSum += SUGGESTION_CONFIG.similarityWeight * simResult.score;
    }
    if (timeProx !== null) {
      activeWeight += SUGGESTION_CONFIG.timeProximityWeight;
      weightedSum += SUGGESTION_CONFIG.timeProximityWeight * timeProx;
    }

    // Normalize by active weight, applying a light confidence factor when group is empty
    const completenessFactor = hasMembers ? 1 : 0.92;
    finalScore = (weightedSum / activeWeight) * completenessFactor;
  } else if (!hasRules || allRulesAllowFallback) {
    // Free-form group name (or soft rule like Shabbat/Kids) falling back to similarity + time
    if (!hasMembers || simResult.rawScore < 0.14) {
      return null;
    }
    if (timeProx !== null) {
      const wSim = SUGGESTION_CONFIG.similarityWeight;
      const wTime = SUGGESTION_CONFIG.timeProximityWeight;
      finalScore = (wSim * simResult.score + wTime * timeProx) / (wSim + wTime);
    } else {
      finalScore = simResult.score * 0.9;
    }
  } else {
    return null;
  }

  // Negative signal: movedOutSignals penalty
  const movedOutSet = getMovedOutTokenSet(movedOutSignals, group.id);
  if (movedOutSet) {
    let penaltyHits = 0;
    for (const tok of recipeProfile.similarityTokens) {
      if (movedOutSet.has(tok)) penaltyHits += 1;
    }
    if (penaltyHits > 0) {
      finalScore -= penaltyHits * SUGGESTION_CONFIG.movedOutPenaltyPerHit;
    }
  }

  if (finalScore < SUGGESTION_CONFIG.minConfidenceThreshold) {
    return null;
  }

  finalScore = Math.min(1, Math.max(0, finalScore));

  // Build concise, explainable Hebrew reason
  let reason = bestRuleReason;
  if (!reason) {
    const sharedLabels = [];
    for (let i = 0; i < simResult.sharedTokens.length && sharedLabels.length < 2; i++) {
      const lbl = recipeProfile.displayByNorm.get(simResult.sharedTokens[i]);
      if (lbl && !sharedLabels.includes(lbl)) sharedLabels.push(lbl);
    }
    if (sharedLabels.length > 0) {
      reason = `כי הוא דומה למתכונים שכבר בקבוצה (${sharedLabels.join(', ')})`;
    } else {
      reason = 'כי הוא דומה למתכונים שכבר בקבוצה';
    }
  }

  return {
    groupId: group.id,
    groupName: group.name || '',
    groupIcon: group.icon || '📁',
    score: Number(finalScore.toFixed(3)),
    confidence:
      finalScore >= SUGGESTION_CONFIG.highConfidenceThreshold ? 'high' : 'medium',
    reason,
    _ruleScore: bestRuleScore,
  };
}

function runSuggestionsWithContexts(
  recipe,
  recipeProfile,
  groupContexts,
  groups,
  context = {}
) {
  if (!recipe || !Array.isArray(groups) || groups.length === 0) return [];

  const assignedSet = getAssignedGroupIds(recipe, groups, context);
  const dismissedSet = normalizeDismissedPairs(context?.dismissedPairs);
  const movedOutSignals = context?.movedOutSignals || null;

  const candidates = [];
  for (let i = 0; i < groupContexts.length; i++) {
    const groupCtx = groupContexts[i];
    const g = groupCtx.group;
    if (!g || !g.id || g.id === '__uncategorized__' || g.scope === 'uncategorized') {
      continue;
    }
    if (assignedSet.has(g.id)) continue;
    if (recipe.id && dismissedSet.has(`${recipe.id}::${g.id}`)) continue;

    const scored = scoreRecipeForGroup(recipeProfile, groupCtx, movedOutSignals);
    if (scored) candidates.push(scored);
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b._ruleScore !== a._ruleScore) return b._ruleScore - a._ruleScore;
    return a.groupName.localeCompare(b.groupName, 'he');
  });

  return candidates.slice(0, SUGGESTION_CONFIG.maxSuggestions).map((item) => ({
    groupId: item.groupId,
    groupName: item.groupName,
    groupIcon: item.groupIcon,
    score: item.score,
    confidence: item.confidence,
    reason: item.reason,
  }));
}

/**
 * Suggests up to SUGGESTION_CONFIG.maxSuggestions groups for a single recipe.
 * Never suggests a group the recipe is already in, never suggests __uncategorized__,
 * and never suggests dismissed pairs.
 */
export function suggestGroupsForRecipe(recipe, groups, allRecipes = [], context = {}) {
  if (!recipe || !Array.isArray(groups) || groups.length === 0) return [];

  const allRecipesById = new Map();
  if (Array.isArray(allRecipes)) {
    for (let i = 0; i < allRecipes.length; i++) {
      const r = allRecipes[i];
      if (r && r.id) allRecipesById.set(r.id, r);
    }
  }

  const profileCache = new Map();
  const getProfile = (r) => {
    if (!r) return null;
    if (r.id && profileCache.has(r.id)) return profileCache.get(r.id);
    const p = buildRecipeProfile(r);
    if (r.id) profileCache.set(r.id, p);
    return p;
  };

  const recipeProfile = getProfile(recipe);
  const groupContexts = groups.map((g) => buildGroupContext(g, allRecipesById, getProfile));
  return runSuggestionsWithContexts(recipe, recipeProfile, groupContexts, groups, context);
}

// ============================================================================
// Performance Memoizer (300+ Recipes)
// ============================================================================

function computeRecipeSignature(recipe) {
  if (!recipe) return 'null';
  const ings = getIngredientStrings(recipe);
  const tags = getTagStrings(recipe);
  const time = getRecipeTimeMinutes(recipe) || 0;
  const colIds = Array.isArray(recipe.collectionIds) ? recipe.collectionIds.join(',') : '';
  return `${recipe.id || ''}|${recipe.title || recipe.name || ''}|${time}|${ings.length}:${ings.join(';')}|${tags.join(',')}|${colIds}`;
}

function computeGroupsSignature(groups) {
  if (!Array.isArray(groups)) return 'empty';
  let sig = '';
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (!g) continue;
    const rIds = Array.isArray(g.recipeIds) ? g.recipeIds.join(',') : '';
    const rCount = Array.isArray(g._recipes) ? g._recipes.length : 0;
    sig += `${g.id || ''}:${g.name || ''}:${g.subtitle || ''}:${g.icon || ''}:${rIds}:${rCount}|`;
  }
  return sig;
}

function computeContextSignature(context, recipeId) {
  if (!context) return 'none';
  let dismissedPart = '';
  if (context.dismissedPairs && recipeId) {
    const prefix = `${recipeId}::`;
    const set = normalizeDismissedPairs(context.dismissedPairs);
    const matching = [];
    for (const k of set) {
      if (k.startsWith(prefix)) matching.push(k);
    }
    matching.sort();
    dismissedPart = matching.join(',');
  }
  let movedOutPart = '';
  if (context.movedOutSignals && typeof context.movedOutSignals === 'object') {
    const keys = Object.keys(context.movedOutSignals).sort();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const vals = context.movedOutSignals[k];
      const arr = vals instanceof Set ? Array.from(vals) : Array.isArray(vals) ? vals : [];
      movedOutPart += `${k}=${arr.join(',')};`;
    }
  }
  let assignedPart = '';
  if (context.alreadyAssignedGroupIds) {
    const arr =
      context.alreadyAssignedGroupIds instanceof Set
        ? Array.from(context.alreadyAssignedGroupIds)
        : Array.isArray(context.alreadyAssignedGroupIds)
        ? context.alreadyAssignedGroupIds
        : [];
    assignedPart = arr.slice().sort().join(',');
  }
  return `${dismissedPart}|${movedOutPart}|${assignedPart}`;
}

/**
 * Creates a memoized suggestion engine instance optimized for 300+ recipes.
 * Changing 1 recipe invalidates only that recipe's cached profile and suggestion entry.
 */
export function createSuggestionMemoizer() {
  const recipeProfileCache = new Map(); // recipeId -> { sig, profile }
  const suggestionCache = new Map(); // recipeId -> { key, result }
  let cachedGroupsKey = '';
  let cachedGroupContexts = null;

  function getOrBuildProfile(recipe) {
    if (!recipe) return null;
    const id = recipe.id;
    const sig = computeRecipeSignature(recipe);
    if (id && recipeProfileCache.has(id)) {
      const entry = recipeProfileCache.get(id);
      if (entry.sig === sig) return entry.profile;
    }
    const profile = buildRecipeProfile(recipe);
    if (id) {
      recipeProfileCache.set(id, { sig, profile });
    }
    return profile;
  }

  function getOrBuildGroupContexts(groups, allRecipes) {
    const gSig = computeGroupsSignature(groups);
    const recipesCount = Array.isArray(allRecipes) ? allRecipes.length : 0;
    const key = `${gSig}::${recipesCount}`;
    if (cachedGroupContexts && cachedGroupsKey === key) {
      return cachedGroupContexts;
    }
    const allRecipesById = new Map();
    if (Array.isArray(allRecipes)) {
      for (let i = 0; i < allRecipes.length; i++) {
        const r = allRecipes[i];
        if (r && r.id) allRecipesById.set(r.id, r);
      }
    }
    cachedGroupContexts = (groups || []).map((g) =>
      buildGroupContext(g, allRecipesById, getOrBuildProfile)
    );
    cachedGroupsKey = key;
    return cachedGroupContexts;
  }

  function getSuggestions(recipe, groups, allRecipes = [], context = {}) {
    if (!recipe || !Array.isArray(groups) || groups.length === 0) return [];
    const rSig = computeRecipeSignature(recipe);
    const gSig = computeGroupsSignature(groups);
    const cSig = computeContextSignature(context, recipe.id);
    const cacheKey = `${rSig}##${gSig}##${cSig}`;

    if (recipe.id && suggestionCache.has(recipe.id)) {
      const cached = suggestionCache.get(recipe.id);
      if (cached.key === cacheKey) {
        return cached.result;
      }
    }

    const recipeProfile = getOrBuildProfile(recipe);
    const groupContexts = getOrBuildGroupContexts(groups, allRecipes);
    const result = runSuggestionsWithContexts(
      recipe,
      recipeProfile,
      groupContexts,
      groups,
      context
    );

    if (recipe.id) {
      suggestionCache.set(recipe.id, { key: cacheKey, result });
    }
    return result;
  }

  function getBulkPlan(recipes, groups, context = {}) {
    if (!Array.isArray(recipes) || !Array.isArray(groups) || groups.length === 0) {
      return [];
    }

    const validGroupIds = new Set();
    const assignedRecipeIds = new Set();
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (!g || !g.id || g.id === '__uncategorized__' || g.scope === 'uncategorized') {
        continue;
      }
      validGroupIds.add(g.id);
      if (Array.isArray(g.recipeIds)) {
        for (let j = 0; j < g.recipeIds.length; j++) {
          assignedRecipeIds.add(g.recipeIds[j]);
        }
      }
      if (Array.isArray(g._recipes)) {
        for (let j = 0; j < g._recipes.length; j++) {
          if (g._recipes[j]?.id) assignedRecipeIds.add(g._recipes[j].id);
        }
      }
    }

    // Warm group contexts once for the whole batch
    getOrBuildGroupContexts(groups, recipes);

    const plan = [];
    for (let i = 0; i < recipes.length; i++) {
      const recipe = recipes[i];
      if (!recipe) continue;

      const isAssignedViaGroup = recipe.id && assignedRecipeIds.has(recipe.id);
      const isAssignedViaRecipe =
        (Array.isArray(recipe.collectionIds) &&
          recipe.collectionIds.some((id) => validGroupIds.has(id))) ||
        (Array.isArray(recipe.groupIds) &&
          recipe.groupIds.some((id) => validGroupIds.has(id)));

      if (isAssignedViaGroup || isAssignedViaRecipe) continue;

      const allSuggestions = getSuggestions(recipe, groups, recipes, context);
      if (allSuggestions.length > 0) {
        const top = allSuggestions[0];
        plan.push({
          recipe,
          suggestion: top,
          allSuggestions,
          preChecked: top.confidence === 'high',
        });
      }
    }

    plan.sort((a, b) => {
      if (a.preChecked !== b.preChecked) return a.preChecked ? -1 : 1;
      return b.suggestion.score - a.suggestion.score;
    });

    return plan;
  }

  function invalidateRecipe(recipeId) {
    if (!recipeId) return;
    recipeProfileCache.delete(recipeId);
    suggestionCache.delete(recipeId);
  }

  function clear() {
    recipeProfileCache.clear();
    suggestionCache.clear();
    cachedGroupsKey = '';
    cachedGroupContexts = null;
  }

  return {
    getSuggestions,
    getBulkPlan,
    invalidateRecipe,
    clear,
  };
}
