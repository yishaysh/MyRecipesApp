import { z } from 'zod';
import {
  Ingredient,
  InstructionStep,
  RecipePlatform,
  ShoppingCategoryItem,
  StructuredRecipe,
  StructuredRecipeSchema
} from '../shared/index.js';
import { CarouselSlide, ExtractorService, RawMediaContent } from './extractor.service.js';
import {
  buildCroppedProxyUrl,
  NormalizedCropBox,
  validateNormalizedCropBox
} from './image-crop.util.js';

const GEMINI_FAILOVER_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-flash-latest',
  'gemini-flash-lite-latest',
  'gemini-2.0-flash',
] as const;

const GEMINI_MODEL_DISCOVERY_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let cachedDiscoveredFlashModels: { models: string[]; fetchedAt: number } | null = null;

export function resetGeminiModelDiscoveryCacheForTest(): void {
  cachedDiscoveredFlashModels = null;
}

function shouldDisableThinkingForModel(model: string): boolean {
  const m = model.toLowerCase();
  if (m.includes('lite') || m.startsWith('gemini-2.0-')) return false;
  return m === 'gemini-flash-latest' || /^gemini-(2\.5|3(?:\.\d+)?|4(?:\.\d+)?)-flash\b/.test(m);
}

function parseEnvGeminiModels(): string[] {
  const raw = process.env.GEMINI_MODELS;
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && /^[a-zA-Z0-9._-]+$/.test(s));
}

function scoreGeminiFlashModel(modelId: string): number {
  const m = modelId.toLowerCase();
  const verMatch = m.match(/^gemini-(\d+)(?:\.(\d+))?/);
  const major = verMatch ? Number(verMatch[1]) : 0;
  const minor = verMatch && verMatch[2] ? Number(verMatch[2]) : 0;
  const isLite = m.includes('lite') ? 0 : 1;
  const isStable = m.includes('preview') || m.includes('exp') ? 0 : 1;
  const isLatestAlias = m.includes('-latest') ? 1 : 0;
  // Always rank stable GA Flash models ahead of preview/experimental models
  // (e.g. stable gemini-2.5-flash beats gemini-3-flash-preview, while stable gemini-3.0-flash beats gemini-2.5-flash).
  return isStable * 1000000 + major * 10000 + minor * 100 + isLite * 10 + (isLatestAlias ? -5 : 0);
}

export async function discoverGeminiFlashModels(
  apiKey: string,
  options: { forceRefresh?: boolean; allowInTest?: boolean } = {}
): Promise<string[]> {
  if (!apiKey) return [];
  if (
    (process.env.NODE_ENV === 'test' || process.env.MOCK_GEMINI_IN_TEST === '1') &&
    !options.allowInTest &&
    process.env.FORCE_LIVE_MODEL_DISCOVERY_IN_TEST !== '1'
  ) {
    return [];
  }

  const now = Date.now();
  if (
    !options.forceRefresh &&
    cachedDiscoveredFlashModels &&
    now - cachedDiscoveredFlashModels.fetchedAt < GEMINI_MODEL_DISCOVERY_TTL_MS
  ) {
    return cachedDiscoveredFlashModels.models;
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}&pageSize=100`,
      { method: 'GET', signal: AbortSignal.timeout(4000) }
    );
    if (!res.ok) {
      return cachedDiscoveredFlashModels?.models || [];
    }
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const rawList = Array.isArray(data?.models) ? data.models : [];
    const flashModels = rawList
      .filter((entry) => {
        const name = String(entry?.name || '');
        const methods = Array.isArray(entry?.supportedGenerationMethods)
          ? entry.supportedGenerationMethods
          : [];
        if (!methods.includes('generateContent')) return false;
        const id = name.replace(/^models\//i, '').toLowerCase();
        if (!id.startsWith('gemini-') || !id.includes('flash')) return false;
        if (/(tts|image|audio|thinking|gemini-1\.|live|robotics)/i.test(id)) return false;
        return true;
      })
      .map((entry) => String(entry.name || '').replace(/^models\//i, '').trim())
      .filter(Boolean);

    const uniqueSorted = Array.from(new Set(flashModels)).sort(
      (a, b) => scoreGeminiFlashModel(b) - scoreGeminiFlashModel(a)
    );
    cachedDiscoveredFlashModels = { models: uniqueSorted, fetchedAt: now };
    return uniqueSorted;
  } catch {
    return cachedDiscoveredFlashModels?.models || [];
  }
}

export async function resolveGeminiModelsToTry(apiKey: string): Promise<string[]> {
  const envModels = parseEnvGeminiModels();
  const discovered = await discoverGeminiFlashModels(apiKey);
  const merged = [...envModels, ...discovered, ...GEMINI_FAILOVER_MODELS];
  return Array.from(new Set(merged));
}

export async function checkGeminiModelsHealth(
  apiKey = process.env.GEMINI_API_KEY || '',
  options: { allowInTest?: boolean } = {}
): Promise<{
  ok: boolean;
  configuredModels: string[];
  discoveredFlashModels: string[];
  missingModels: string[];
}> {
  const configuredModels = Array.from(new Set([...parseEnvGeminiModels(), ...GEMINI_FAILOVER_MODELS]));
  if (!apiKey) {
    return { ok: false, configuredModels, discoveredFlashModels: [], missingModels: [] };
  }
  const discoveredFlashModels = await discoverGeminiFlashModels(apiKey, {
    forceRefresh: true,
    allowInTest: options.allowInTest,
  });
  if (discoveredFlashModels.length === 0) {
    return { ok: false, configuredModels, discoveredFlashModels: [], missingModels: [] };
  }
  const discoveredSet = new Set(discoveredFlashModels.map((m) => m.toLowerCase()));
  const missingModels = configuredModels.filter((m) => !discoveredSet.has(m.toLowerCase()));
  if (missingModels.length > 0) {
    console.warn(`[GEMINI_MODEL_HEALTH] Models not found in ListModels: ${missingModels.join(', ')}`);
  }
  return {
    ok: missingModels.length === 0,
    configuredModels,
    discoveredFlashModels: discoveredFlashModels.slice(0, 10),
    missingModels,
  };
}

export interface DiscoveredDish {
  dishId: string;
  slideIndex: number;
  title: string;
  summary: string;
  imageUrl?: string;
  videoUrl?: string;
  slideText?: string;
  aiCompleted: boolean;
  cropBox?: NormalizedCropBox | null;
  sharedSlideCount?: number;
  isRecipe?: boolean;
  nonRecipeReason?: string;
}

export interface CarouselFilterResult {
  kept: DiscoveredDish[];
  dropped: Array<{ dish: DiscoveredDish; reasonCode: NonRecipeReasonCode; reason: string }>;
  allRejected: boolean;
  primaryReasonCode?: NonRecipeReasonCode;
  primaryReason?: string;
}

export interface MultiDishDiscoveryResult {
  isMultiDish: boolean;
  groupLabel: string;
  dishes: DiscoveredDish[];
}

export type NonRecipeReasonCode =
  | 'empty_or_unavailable'
  | 'login_wall'
  | 'fitness_workout'
  | 'skincare_cosmetics'
  | 'gardening_plants'
  | 'product_page'
  | 'shopping_list_only'
  | 'non_culinary_content'
  | 'missing_recipe_structure';

export interface RecipePlausibilityResult {
  verdict: 'recipe' | 'unsure' | 'not_a_recipe';
  reasonCode?: NonRecipeReasonCode;
  message?: string;
  subMessage?: string;
}

export interface ParseRecipeOptions {
  confirmSaveAnyway?: boolean;
}

export const NOT_A_RECIPE_PRIMARY_MESSAGE = 'לא נמצא מתכון בתוכן הזה';
export const NOT_A_RECIPE_LINK_MESSAGE = 'לא נמצא מתכון בקישור הזה. נראה שהתוכן אינו קשור לבישול.';
export const UNCERTAIN_RECIPE_PRIMARY_MESSAGE = 'לא בטוח שזה מתכון - לשמור בכל זאת?';

export class NonRecipeContentError extends Error {
  public readonly statusCode = 422;
  public readonly code = 'NOT_A_RECIPE';
  public readonly reasonCode: NonRecipeReasonCode;
  public readonly subMessage: string;

  constructor(reasonCode: NonRecipeReasonCode, subMessage: string, message = NOT_A_RECIPE_PRIMARY_MESSAGE) {
    super(message);
    this.name = 'NonRecipeContentError';
    this.reasonCode = reasonCode;
    this.subMessage = subMessage;
  }
}

export class UncertainRecipeError extends Error {
  public readonly statusCode = 200;
  public readonly code = 'UNCERTAIN_RECIPE';
  public readonly reason: string;
  public readonly candidateRecipe: StructuredRecipe;

  constructor(reason: string, candidateRecipe: StructuredRecipe, message = UNCERTAIN_RECIPE_PRIMARY_MESSAGE) {
    super(message);
    this.name = 'UncertainRecipeError';
    this.reason = reason;
    this.candidateRecipe = candidateRecipe;
  }
}

/**
 * Returns true when a URL points to a stock photography host (Unsplash/Pexels/Pixabay)
 * or a legacy emoji/themed placeholder SVG.
 */
export function isStockPhotoUrl(url?: unknown): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/(?:^https?:\/\/)?(?:www\.|images\.|cdn\.)?(?:unsplash\.com|pexels\.com|pixabay\.com)(?:\/|$|\?)/i.test(trimmed)) {
    return true;
  }
  if (/^data:image\/svg\+xml/i.test(trimmed)) {
    return /מתכון ללא תמונה|מתכון SousChef AI|🍰|🥗|🍝|🍕|🍔|🍖|🐟|🥖|🍳/.test(trimmed);
  }
  return false;
}

const LOGIN_WALL_REGEX =
  /\b(log\s*in\s+to\s+(?:instagram|facebook|tiktok|see\s+photos|continue)|sign\s*up\s+to\s+see|login\s*[•·-]\s*instagram|you\s+must\s+log\s*in|requires?\s+log\s*in)\b|התחבר(?:ו)?\s+(?:כדי\s+לראות|כדי\s+לצפות|לאינסטגרם|לפייסבוק|לטיקטוק)|העמוד\s+דורש\s+התחברות/i;

const UNAVAILABLE_PAGE_REGEX =
  /\b(page\s+not\s+found|this\s+content\s+isn'?t\s+available|sorry,?\s+this\s+page\s+isn'?t\s+available|content\s+unavailable|video\s+currently\s+unavailable|404\s+not\s+found)\b|העמוד\s+(?:אינו|לא)\s+זמין|התוכן\s+(?:אינו|לא)\s+זמין|העמוד\s+לא\s+נמצא/i;

const PRODUCT_URL_REGEX =
  /\/(?:product|products|shop|store|item|dp|cart|checkout)\b|peterthomasroth\./i;

const PRODUCT_PROMO_REGEX =
  /\b(add\s+to\s+cart|buy\s+now|shop\s+now|discount\s+code|promo\s+code|use\s+code|affiliate\s+link|limited\s+offer|free\s+shipping|sku:|firmx|eye_easy|giveaway|sponsored|flash\s+sale)\b|הוסף\s+לסל|קוד\s+קופון|קוד\s+הנחה|קישור\s+לרכישה|מחיר\s+מבצע|משלוח\s+חינם|לרכישה\s+באתר|מבצע\s+(?:מטורף|בלעדי|מוגבל|חם|היום)|הנחה\s+של|מוצר\s+(?:חובה|מומלץ|חדש)/i;

const FITNESS_WORKOUT_REGEX =
  /\b(workout|workouts|fitness|exercise|exercises|stretching|stretches|side\s+stretch(?:es|ing)?|mobility(?:\s+routine)?|pilates|cardio|abs\s+workout|gym\s+routine|yoga(?:\s+flow)?|qi\s*-?\s*gong|qigong|exercise\s+mat|yoga\s+mat|neck\s+(?:rolls?|circles?|stretch(?:es)?)|pelvic\s+circles?|hip\s+circles?|shoulder\s+(?:rolls?|circles?)|knee\s+lifts?|lower\s+back|upper\s+back|push-?ups?|squats?|lunges?|plank|warm-?up(?:\s+routine)?|cool-?down|breathing\s+exercise|posture)\b|סיבובי\s+צוואר|מתיח(?:ה|ות)\s+צד|מתיח(?:ה|ות)|סיבובי\s+אגן|סיבובי\s+כתפיים|הרמות\s+ברכיים|נשימות(?:\s+(?:סדירות|עמוקות|מודרכות))?|גב\s+תחתון|גב\s+עליון|כתפיים|צ['׳]י[-\s]?קונג|אימון(?:\s+(?:בוקר|כושר|ביתי|יומי|קצר|מלא))?|תרגיל(?:י|ים)?(?:\s+(?:כושר|מוביליטי|גמישות|מתיחות|נשימה|בוקר|בטן|גב|שחרור))?|כושר(?:\s+גופני)?|פילאטיס|יוגה|מזרן\s+(?:התעמלות|יוגה|אימון)|מזרון\s+(?:התעמלות|יוגה|אימון)|נעלי\s+(?:התעמלות|ספורט|ריצה)|פרקי\s+כף\s+יד|חימום\s+מפרקים|שחרור\s+(?:שרירים|מפרקים|גב|צוואר|כתפיים)|כפיפות\s+בטן|שכיבות\s+סמיכה|סקוואטים|לאנג['׳]?ים|פלאנק|מוביליטי|גמישות|עמוד\s+שדרה|יציבה/i;

const SKINCARE_COSMETICS_REGEX =
  /\b(skincare|skin\s*care|eye\s+cream|face\s+cream|anti-?aging|serum|wrinkles|retinol|hyaluronic|scalp|hair\s+oil|hair\s+mask|hair\s+growth|hair\s+loss|hair\s+care|moisturizer|cleanser|sunscreen|spf\s*\d+|exfoliat|cosmetics|makeup(?:\s+routine)?)\b|קרם\s+(?:עיניים|פנים|לחות|לילה|יום|הגנה)|טיפוח\s+(?:העור|הפנים|השיער)|סרום(?:\s+(?:לפנים|לעיניים|לשיער))?|קמטים|קרקפת|נשירת\s+שיער|צמיחת\s+שיער|מסיכ(?:ה|ת)\s+(?:פנים|לפנים|שיער|לשיער)|מסכ(?:ה|ת)\s+(?:פנים|לפנים|שיער|לשיער)|שמן\s+לשיער|גלעין\s+אבוקדו\s+לשיער|לשיער\s+(?:בריא|מלא|חזק|רך)|רטינול|חומצה\s+היאלורונית|מקדם\s+הגנה|פילינג\s+לפנים|איפור|קוסמטיקה/i;

const GARDENING_PLANTS_REGEX =
  /\b(gardening|houseplant|houseplants|potting\s+soil|repotting|fertilizer|succulent|monstera|pruning|seedlings)\b|גינון|צמחי\s+בית|עציץ|עציצים|שתילה|השקיית\s+צמחים|דשן\s+לצמחים|אדמת\s+שתילה|ייחורים|השרשת\s+צמחים/i;

const MOTIVATION_ARTICLE_REGEX =
  /\b(motivation|mindset|self[- ]improvement|affirmations|life\s+lesson|productivity\s+hack|morning\s+affirmation|meme|funny\s+video|outfit\s+of\s+the\s+day|ootd|lifestyle\s+vlog)\b|התפתחות\s+אישית|העצמה\s+אישית|מוטיבציה|ציטוט\s+השראה|טיפים\s+להצלחה|ניהול\s+זמן|לייף\s*סטייל|מם\s+מצחיק|לוק\s+היום/i;

const NON_FOOD_INGREDIENT_REGEX =
  /^(?:מזרן|מזרון|נעלי|נעליים|בגדי|חולצת|מכנסי|משקולת|משקולות|גומייה|גומיית|כסא|כיסא|קיר|מגבת|טיימר|שעון\s+עצר|נשימות|נשימה|שאיפה|נשיפה|תרגיל|מתיחה|תנוחה|יציבה|שיווי\s+משקל|פרקי\s+כף\s+יד|מפרקים|צוואר|אגן|ברכיים|כתפיים|גב|עמוד\s+שדרה|שרירים|קרם(?:\s+(?:עיניים|פנים|לחות|הגנה))?|סרום|שמפו|מרכך(?:\s+שיער)?|מברשת(?:\s+שיער)?|עציץ|אדמה|אדמת\s+שתילה|דשן|סבון\s+פנים|פילינג|בושם|מייקאפ|מסקרה|שפתון|מוצר|קופון|הנחה|מבצע|זמן\s+פנוי|רצון\s+טוב|מוזיקה|אפליקציה|טלפון|אין|ללא|כלום|exercise\s+mat|yoga\s+mat|mat|sneakers|running\s+shoes|dumbbells?|resistance\s+band|band|chair|wall|towel|timer|breathing|breath|stretch|posture|balance|wrists?|neck|hips?|pelvis|knees?|shoulders?|back|spine|muscles?|eye\s+cream|face\s+cream|cream|serum|shampoo|conditioner|makeup|skincare|potting\s+soil|fertilizer|product|coupon|discount|music|phone|app|n\/a|none|nothing)(?:\s|$|[.,!?:;])/i;

const CULINARY_STRONG_SIGNAL_REGEX =
  /\b(recipe|bake|boil|simmer|fry|saute|roast|grill|whisk|knead|chop|dice|slice|oven|skillet|pan|pot|dough|flour|sugar|salt|pepper|garlic|onion|olive\s+oil|butter|sauce|salad|soup|cake|cookies|pasta|spaghetti|chicken|beef|salmon|fish|tuna|egg|eggs|cheese|cream\s+cheese|yogurt|milk|cream|chocolate|vanilla|cinnamon|tomato|tomatoes|cucumber|potato|potatoes|avocado|rice|bread|tofu|chickpeas|lentils|tea|mint|lemon|honey|coffee|smoothie|infusion|tbsp|tsp|cup|cups|grams?|preheat|hummus|shakshuka|pizza|taco|burger|steak|risotto|lasagna|pancake|brownies|tiramisu|sushi|ramen|curry)\b|מתכון|מצרכים|הוראות\s+הכנה|אופן\s+ההכנה|אפייה|לאפות|אופים|לבשל|מבשלים|לטגן|מטגנים|לצלות|צולים|לערבב|מערבבים|ללוש|להקציף|בצק|קמח|סוכר|מלח|פלפל|שום|בצל|שמן\s+זית|שמן|חמאה|תנור|מחבת|סיר|תבנית|רוטב|סלט|מרק|עוגה|עוגת|עוגיות|פסטה|ספגטי|עוף|בשר|אסאדו|סלמון|דג|דגים|טונה|ביצים|ביצה|חלמונים|גבינה|יוגורט|חלב|שמנת|שוקולד|וניל|קינמון|עגבני(?:ה|ות)|מלפפון|תפוחי\s+אדמה|בטטה|אבוקדו|אורז|לחם|חלה|פוקאצ['׳]?ה|פיצה|בורקס|שניצל|קציצות|קבב|טופו|חומוס|עדשים|קוסקוס|חמין|פנקייק|שקשוקה|טאקו|המבורגר|סטייק|ריזוטו|לזניה|טירמיסו|סושי|ראמן|קארי|בראוניז|מוס|תה|חליטה|נענע|לימון|דבש|קפה|שייק|משקה|כפות|כף|כפית|כפיות|כוס|כוסות|גרם|ק"ג|מ"ל|תבשיל|מנה|מנות|קדירה|מוקפץ|צלי|מאפה|קינוח/i;

const COOKING_ACTION_VERB_REGEX =
  /\b(bake|boil|simmer|fry|saute|roast|grill|whisk|mix|stir|blend|chop|dice|slice|marinate|season|serve|cook|heat|preheat|pour|fold|knead|spread|melt|steep|brew)\b|אופים|לאפות|מבשלים|לבשל|מטגנים|לטגן|צולים|לצלות|מערבבים|לערבב|טורפים|לטרוף|מקציפים|להקציף|קוצצים|לקצוץ|חותכים|לחתוך|מחממים|לחמם|מרתיחים|להרתיח|יוצקים|לצקת|מוסיפים|להוסיף|מתבלים|לתבל|מגישים|להגיש|מורחים|למרוח|לשים|ללוש|ממיסים|להמיס|מבשל|אופה|טוחנים|לטחון|סוחטים|לסחוט|צורבים|לצרוב|מקפיצים|להקפיץ/i;

const SHOPPING_LIST_HEADER_REGEX =
  /(?:^|\n)\s*(?:רשימת\s+קניות|לקנות\s+בסופר|קניות\s+לסופר|shopping\s+list|grocery\s+list|groceries)\s*[:：]?/i;

function mapNonRecipeReasonToHebrew(reasonCode: NonRecipeReasonCode): string {
  switch (reasonCode) {
    case 'empty_or_unavailable':
      return 'העמוד ריק או לא זמין כרגע';
    case 'login_wall':
      return 'העמוד דורש התחברות ולא ניתן לקרוא את תוכנו';
    case 'fitness_workout':
      return 'נראה שמדובר בתוכן כושר, תנועה או מתיחות ולא במתכון אוכל';
    case 'skincare_cosmetics':
      return 'נראה שמדובר בתוכן טיפוח, קוסמטיקה או שיער ולא במתכון אוכל';
    case 'gardening_plants':
      return 'נראה שמדובר בתוכן גינון וצמחים ולא במתכון אוכל';
    case 'product_page':
      return 'נראה שמדובר בדף מוצר או פרסומת ולא במתכון';
    case 'shopping_list_only':
      return 'נראה שזו רשימת קניות או רשימת מצרכים ללא שלבי הכנה';
    case 'missing_recipe_structure':
      return 'לא נמצאו מספיק מצרכים ושלבי הכנה כדי לבנות מתכון';
    default:
      return 'התוכן אינו מתאר מתכון אוכל או הוראות בישול';
  }
}

function inferReasonCodeFromText(text: string, sourceUrl = ''): NonRecipeReasonCode {
  if (LOGIN_WALL_REGEX.test(text)) return 'login_wall';
  if (UNAVAILABLE_PAGE_REGEX.test(text)) return 'empty_or_unavailable';
  if (FITNESS_WORKOUT_REGEX.test(text)) return 'fitness_workout';
  if (SKINCARE_COSMETICS_REGEX.test(text)) return 'skincare_cosmetics';
  if (GARDENING_PLANTS_REGEX.test(text)) return 'gardening_plants';
  if (PRODUCT_URL_REGEX.test(sourceUrl) || PRODUCT_PROMO_REGEX.test(text)) return 'product_page';
  if (SHOPPING_LIST_HEADER_REGEX.test(text)) return 'shopping_list_only';
  return 'non_culinary_content';
}

/**
 * Shared deterministic + LLM-assisted recipe plausibility gate.
 * Accepts a RawMediaContent, a StructuredRecipe (or partial parsed recipe),
 * or an envelope `{ recipe, raw, llmVerdict, llmReason }`.
 */
export function classifyRecipePlausibility(recipeOrRaw: any): RecipePlausibilityResult {
  if (!recipeOrRaw || typeof recipeOrRaw !== 'object') {
    return {
      verdict: 'not_a_recipe',
      reasonCode: 'empty_or_unavailable',
      message: NOT_A_RECIPE_PRIMARY_MESSAGE,
      subMessage: mapNonRecipeReasonToHebrew('empty_or_unavailable'),
    };
  }

  const isEnvelope = 'recipe' in recipeOrRaw || 'raw' in recipeOrRaw || 'llmVerdict' in recipeOrRaw;
  const recipe = isEnvelope
    ? recipeOrRaw.recipe
    : (Array.isArray(recipeOrRaw.ingredients) || Array.isArray(recipeOrRaw.instructions) ? recipeOrRaw : null);
  const raw = isEnvelope
    ? recipeOrRaw.raw
    : (!recipe && ('captionText' in recipeOrRaw || 'sourceUrl' in recipeOrRaw || 'inlineImageBase64' in recipeOrRaw) ? recipeOrRaw : null);

  const llmVerdict: boolean | 'unsure' | undefined =
    isEnvelope ? recipeOrRaw.llmVerdict : recipeOrRaw.isRecipe;
  const llmReason: string = String(
    (isEnvelope ? recipeOrRaw.llmReason : (recipeOrRaw.nonRecipeReason || recipeOrRaw.uncertainReason)) || ''
  ).trim();

  const sourceUrl = String(recipe?.sourceUrl || raw?.sourceUrl || '').trim();
  const rawCaption = String(raw?.captionText || '').trim();
  const rawTranscript = String(raw?.audioTranscript || '').trim();
  const rawTitleHint = String(raw?.titleHint || '').trim();
  const hasInlineImage = Boolean(raw?.inlineImageBase64);
  const hasCarouselMedia = Boolean(
    (Array.isArray(raw?.carouselImages) && raw.carouselImages.length > 0) ||
    (Array.isArray(raw?.carouselSlides) && raw.carouselSlides.length > 0)
  );

  const rawCombined = [rawTitleHint, rawCaption, rawTranscript].filter(Boolean).join('\n').trim();

  // Extract structured recipe fields when available
  const recipeTitle = String(recipe?.title || '').trim();
  const recipeDesc = String(recipe?.description || '').trim();
  const recipeTags = Array.isArray(recipe?.tags) ? recipe.tags.map((t: any) => String(t || '')) : [];
  const ingredientsArr: any[] = Array.isArray(recipe?.ingredients) ? recipe.ingredients : [];
  const instructionsArr: any[] = Array.isArray(recipe?.instructions) ? recipe.instructions : [];

  const ingredientNames = ingredientsArr
    .map((ing) => (typeof ing === 'string' ? ing : String(ing?.name || ing?.originalText || '')).trim())
    .filter(Boolean);
  const instructionTexts = instructionsArr
    .map((st) => (typeof st === 'string' ? st : String(st?.instruction || st?.text || '')).trim())
    .filter(Boolean);

  const recipeCombined = [recipeTitle, recipeDesc, ...recipeTags, ...ingredientNames, ...instructionTexts]
    .filter(Boolean)
    .join('\n')
    .trim();

  const allText = [recipeCombined, rawCombined].filter(Boolean).join('\n').trim();

  // 1. Explicit LLM hard rejection
  if (llmVerdict === false) {
    const inferred = inferReasonCodeFromText(`${llmReason}\n${allText}`, sourceUrl);
    return {
      verdict: 'not_a_recipe',
      reasonCode: inferred,
      message: NOT_A_RECIPE_PRIMARY_MESSAGE,
      subMessage: llmReason || mapNonRecipeReasonToHebrew(inferred),
    };
  }

  // 2. Empty / unreachable page check (when inspecting raw input without images)
  if (raw && !recipe && !hasInlineImage && !hasCarouselMedia) {
    const cleanedRaw = rawCaption.replace(/^מתכון מ-[^\n]+$/i, '').trim();
    const effectiveRaw = `${cleanedRaw} ${rawTranscript}`.trim();
    if (effectiveRaw.length === 0) {
      return {
        verdict: 'not_a_recipe',
        reasonCode: 'empty_or_unavailable',
        message: NOT_A_RECIPE_PRIMARY_MESSAGE,
        subMessage: mapNonRecipeReasonToHebrew('empty_or_unavailable'),
      };
    }
  }

  const hasCulinarySignals = CULINARY_STRONG_SIGNAL_REGEX.test(allText);

  // 3. Login wall & unavailable page detection
  if (LOGIN_WALL_REGEX.test(allText) && !hasCulinarySignals) {
    return {
      verdict: 'not_a_recipe',
      reasonCode: 'login_wall',
      message: NOT_A_RECIPE_PRIMARY_MESSAGE,
      subMessage: mapNonRecipeReasonToHebrew('login_wall'),
    };
  }
  if (UNAVAILABLE_PAGE_REGEX.test(allText) && !hasCulinarySignals) {
    return {
      verdict: 'not_a_recipe',
      reasonCode: 'empty_or_unavailable',
      message: NOT_A_RECIPE_PRIMARY_MESSAGE,
      subMessage: mapNonRecipeReasonToHebrew('empty_or_unavailable'),
    };
  }

  // 4. Hard non-recipe topical gates (even if LLM tried to hallucinate culinary wording)
  if (FITNESS_WORKOUT_REGEX.test(allText)) {
    const fitnessHits = (allText.match(new RegExp(FITNESS_WORKOUT_REGEX.source, 'gi')) || []).length;
    const nonFoodIngHits = ingredientNames.filter((n) => NON_FOOD_INGREDIENT_REGEX.test(n)).length;
    // Reject if fitness dominates, or non-food ingredients appear, or no strong culinary recipe signals exist
    if (nonFoodIngHits > 0 || !hasCulinarySignals || fitnessHits >= 2 || FITNESS_WORKOUT_REGEX.test(recipeTitle || rawTitleHint)) {
      return {
        verdict: 'not_a_recipe',
        reasonCode: 'fitness_workout',
        message: NOT_A_RECIPE_PRIMARY_MESSAGE,
        subMessage: mapNonRecipeReasonToHebrew('fitness_workout'),
      };
    }
  }

  if (SKINCARE_COSMETICS_REGEX.test(allText)) {
    // Skincare / hair care (e.g. avocado pit oil for hair, eye cream, serum) is NEVER an edible food recipe
    return {
      verdict: 'not_a_recipe',
      reasonCode: 'skincare_cosmetics',
      message: NOT_A_RECIPE_PRIMARY_MESSAGE,
      subMessage: mapNonRecipeReasonToHebrew('skincare_cosmetics'),
    };
  }

  if (GARDENING_PLANTS_REGEX.test(allText) && (!hasCulinarySignals || GARDENING_PLANTS_REGEX.test(recipeTitle || rawTitleHint))) {
    return {
      verdict: 'not_a_recipe',
      reasonCode: 'gardening_plants',
      message: NOT_A_RECIPE_PRIMARY_MESSAGE,
      subMessage: mapNonRecipeReasonToHebrew('gardening_plants'),
    };
  }

  if (PRODUCT_URL_REGEX.test(sourceUrl) && !hasCulinarySignals) {
    return {
      verdict: 'not_a_recipe',
      reasonCode: 'product_page',
      message: NOT_A_RECIPE_PRIMARY_MESSAGE,
      subMessage: mapNonRecipeReasonToHebrew('product_page'),
    };
  }

  if (PRODUCT_PROMO_REGEX.test(allText) && !hasCulinarySignals) {
    return {
      verdict: 'not_a_recipe',
      reasonCode: 'product_page',
      message: NOT_A_RECIPE_PRIMARY_MESSAGE,
      subMessage: mapNonRecipeReasonToHebrew('product_page'),
    };
  }

  if (MOTIVATION_ARTICLE_REGEX.test(allText) && !hasCulinarySignals) {
    return {
      verdict: 'not_a_recipe',
      reasonCode: 'non_culinary_content',
      message: NOT_A_RECIPE_PRIMARY_MESSAGE,
      subMessage: mapNonRecipeReasonToHebrew('non_culinary_content'),
    };
  }

  // 5. Plain shopping list without preparation steps (raw text check before LLM)
  if (raw && !recipe && !hasInlineImage && !hasCarouselMedia) {
    const hasCookingVerb = COOKING_ACTION_VERB_REGEX.test(rawCombined);
    if (SHOPPING_LIST_HEADER_REGEX.test(rawCombined) && !hasCookingVerb) {
      return {
        verdict: 'not_a_recipe',
        reasonCode: 'shopping_list_only',
        message: NOT_A_RECIPE_PRIMARY_MESSAGE,
        subMessage: mapNonRecipeReasonToHebrew('shopping_list_only'),
      };
    }
    // Bullet/line-per-item shopping list with >= 3 short lines and ZERO cooking verbs
    const lines = rawCaption.split('\n').map((l) => l.trim()).filter(Boolean);
    const shortListLines = lines.filter((l) => l.length <= 28 && !/[.!?]$/.test(l));
    if (lines.length >= 4 && shortListLines.length === lines.length && !hasCookingVerb && !/מתכון|הכנה|בתגובות|comments/i.test(rawCombined)) {
      return {
        verdict: 'not_a_recipe',
        reasonCode: 'shopping_list_only',
        message: NOT_A_RECIPE_PRIMARY_MESSAGE,
        subMessage: mapNonRecipeReasonToHebrew('shopping_list_only'),
      };
    }
  }

  // 6. Structured recipe safety net checks (enforced even when LLM returned isRecipe: true)
  if (recipe) {
    const validFoodIngredients = ingredientNames.filter((name) => isPlausibleFoodIngredient(name));
    const nonFoodHits = ingredientNames.filter((name) => !isPlausibleFoodIngredient(name));

    // Reject if non-food or garbage "ingredients" were hallucinated (e.g. exercise mat, sneakers, breathing, wrists, "---")
    if (ingredientNames.length > 0) {
      if (
        validFoodIngredients.length === 0 ||
        nonFoodHits.length >= 2 ||
        nonFoodHits.length / ingredientNames.length >= 0.25 ||
        (nonFoodHits.length >= 1 && !hasCulinarySignals)
      ) {
        const inferred = inferReasonCodeFromText(`${nonFoodHits.join(' ')} ${allText}`, sourceUrl);
        return {
          verdict: 'not_a_recipe',
          reasonCode: inferred === 'non_culinary_content' ? 'missing_recipe_structure' : inferred,
          message: NOT_A_RECIPE_PRIMARY_MESSAGE,
          subMessage: mapNonRecipeReasonToHebrew(inferred),
        };
      }
    }

    // Shopping list turned into recipe with no instructions
    if (validFoodIngredients.length >= 2 && instructionTexts.length === 0) {
      return {
        verdict: 'not_a_recipe',
        reasonCode: 'shopping_list_only',
        message: NOT_A_RECIPE_PRIMARY_MESSAGE,
        subMessage: mapNonRecipeReasonToHebrew('shopping_list_only'),
      };
    }

    // Missing core recipe structure (0 plausible food ingredients or < 1 instruction)
    if (validFoodIngredients.length === 0 || instructionTexts.length < 1) {
      return {
        verdict: 'not_a_recipe',
        reasonCode: 'missing_recipe_structure',
        message: NOT_A_RECIPE_PRIMARY_MESSAGE,
        subMessage: mapNonRecipeReasonToHebrew('missing_recipe_structure'),
      };
    }

    const instructionsCombined = instructionTexts.join(' ');
    const hasCookingAction = COOKING_ACTION_VERB_REGEX.test(instructionsCombined);

    // Reject hallucinated non-food recipes that lack BOTH culinary terms AND cooking verbs
    if (!hasCulinarySignals && !hasCookingAction) {
      const inferred = inferReasonCodeFromText(allText, sourceUrl);
      return {
        verdict: 'not_a_recipe',
        reasonCode: inferred,
        message: NOT_A_RECIPE_PRIMARY_MESSAGE,
        subMessage: mapNonRecipeReasonToHebrew(inferred),
      };
    }

    if (validFoodIngredients.length < 2) {
      // Single-ingredient preparation with a culinary action is borderline ("unsure") rather than hard crash,
      // unless it lacks culinary signals altogether
      if (hasCulinarySignals && hasCookingAction) {
        return {
          verdict: 'unsure',
          message: UNCERTAIN_RECIPE_PRIMARY_MESSAGE,
          subMessage: llmReason || 'נמצא מצרך אחד בלבד — לא בטוח שזה מתכון מלא',
        };
      }
      return {
        verdict: 'not_a_recipe',
        reasonCode: 'missing_recipe_structure',
        message: NOT_A_RECIPE_PRIMARY_MESSAGE,
        subMessage: mapNonRecipeReasonToHebrew('missing_recipe_structure'),
      };
    }
  }

  // 7. Uncertain / borderline verdict (LLM-flagged or ultra-minimal food snippet)
  if (llmVerdict === 'unsure') {
    return {
      verdict: 'unsure',
      message: UNCERTAIN_RECIPE_PRIMARY_MESSAGE,
      subMessage: llmReason || 'התוכן חלקי או גבולי — לא בטוח שזה מתכון מלא',
    };
  }

  if (recipe && ingredientNames.length <= 2 && instructionTexts.length === 1 && instructionTexts[0].length < 40 && !COOKING_ACTION_VERB_REGEX.test(instructionTexts[0])) {
    return {
      verdict: 'unsure',
      message: UNCERTAIN_RECIPE_PRIMARY_MESSAGE,
      subMessage: 'נמצאו מעט פרטים והוראות קצרות מאוד — לא בטוח שזה מתכון מלא',
    };
  }

  return { verdict: 'recipe' };
}

const GARBAGE_INGREDIENT_REGEX =
  /^(?:[\s\d.,\-–—_•*+/:;!?()[\]{}]+|(.)\1{2,}|test|foo|bar|baz|asdf|qwerty|xxx+|placeholder|item\s*\d*|מצרך\s*\d*|דוגמה|סתם|בדיקה)$/i;

/**
 * Deterministic server-side check verifying that an ingredient name looks like
 * plausible edible food rather than exercise equipment, body parts, cosmetics, or garbage.
 */
export function isPlausibleFoodIngredient(rawName: unknown): boolean {
  if (typeof rawName !== 'string') return false;
  const trimmed = rawName.trim();
  if (trimmed.length < 2) return false;
  // Require at least 2 Hebrew or Latin letters
  const letters = trimmed.match(/[\p{L}]/gu);
  if (!letters || letters.length < 2) return false;
  if (GARBAGE_INGREDIENT_REGEX.test(trimmed)) return false;
  if (NON_FOOD_INGREDIENT_REGEX.test(trimmed)) return false;
  if (FITNESS_WORKOUT_REGEX.test(trimmed)) return false;
  if (SKINCARE_COSMETICS_REGEX.test(trimmed)) return false;
  if (GARDENING_PLANTS_REGEX.test(trimmed)) return false;
  if (PRODUCT_PROMO_REGEX.test(trimmed)) return false;
  return true;
}

/**
 * Filters discovered carousel dishes deterministically, dropping any slide/dish
 * that is flagged non-recipe by the model OR matches non-food/fitness/promo patterns
 * OR lacks any plausible culinary/food signal.
 */
export function filterCarouselDishesForRecipes(
  dishes: DiscoveredDish[],
  context?: { groupLabel?: string; captionText?: string; sourceUrl?: string }
): CarouselFilterResult {
  if (!Array.isArray(dishes) || dishes.length === 0) {
    return { kept: [], dropped: [], allRejected: false };
  }

  const keptRaw: DiscoveredDish[] = [];
  const dropped: Array<{ dish: DiscoveredDish; reasonCode: NonRecipeReasonCode; reason: string }> = [];
  const sourceUrl = context?.sourceUrl || '';
  const postContextText = [context?.groupLabel || '', context?.captionText || ''].filter(Boolean).join('\n');
  const postContextIsNonFood =
    FITNESS_WORKOUT_REGEX.test(postContextText) ||
    SKINCARE_COSMETICS_REGEX.test(postContextText) ||
    GARDENING_PLANTS_REGEX.test(postContextText) ||
    PRODUCT_PROMO_REGEX.test(postContextText);

  for (const dish of dishes) {
    if (!dish || typeof dish.title !== 'string' || !dish.title.trim()) {
      continue;
    }

    // 1. Respect explicit model non-recipe classification
    if (dish.isRecipe === false) {
      const reasonText = (dish.nonRecipeReason || '').trim();
      const reasonCode = inferReasonCodeFromText(`${reasonText}\n${dish.title}\n${dish.summary || ''}`, sourceUrl);
      dropped.push({
        dish,
        reasonCode,
        reason: reasonText || mapNonRecipeReasonToHebrew(reasonCode),
      });
      continue;
    }

    const titleText = dish.title.trim();
    const dishText = [titleText, dish.summary || '', dish.slideText || ''].filter(Boolean).join('\n').trim();
    const hasFoodSignal =
      CULINARY_STRONG_SIGNAL_REGEX.test(dishText) ||
      COOKING_ACTION_VERB_REGEX.test(dishText);

    // 2. Hard topical non-recipe rejection on slide/dish content
    if (FITNESS_WORKOUT_REGEX.test(titleText) || (FITNESS_WORKOUT_REGEX.test(dishText) && !hasFoodSignal)) {
      dropped.push({
        dish,
        reasonCode: 'fitness_workout',
        reason: mapNonRecipeReasonToHebrew('fitness_workout'),
      });
      continue;
    }

    if (SKINCARE_COSMETICS_REGEX.test(dishText)) {
      dropped.push({
        dish,
        reasonCode: 'skincare_cosmetics',
        reason: mapNonRecipeReasonToHebrew('skincare_cosmetics'),
      });
      continue;
    }

    if (GARDENING_PLANTS_REGEX.test(titleText) || (GARDENING_PLANTS_REGEX.test(dishText) && !hasFoodSignal)) {
      dropped.push({
        dish,
        reasonCode: 'gardening_plants',
        reason: mapNonRecipeReasonToHebrew('gardening_plants'),
      });
      continue;
    }

    if (PRODUCT_PROMO_REGEX.test(titleText) || (PRODUCT_PROMO_REGEX.test(dishText) && !hasFoodSignal)) {
      dropped.push({
        dish,
        reasonCode: 'product_page',
        reason: mapNonRecipeReasonToHebrew('product_page'),
      });
      continue;
    }

    if (MOTIVATION_ARTICLE_REGEX.test(titleText) || (MOTIVATION_ARTICLE_REGEX.test(dishText) && !hasFoodSignal)) {
      dropped.push({
        dish,
        reasonCode: 'non_culinary_content',
        reason: mapNonRecipeReasonToHebrew('non_culinary_content'),
      });
      continue;
    }

    // 3. Require at least one food/cooking signal on the slide stub so generic non-food slides
    // (especially AI-completed stubs with no recipe text) cannot masquerade as recipes
    if (!hasFoodSignal) {
      const reasonCode = postContextIsNonFood
        ? inferReasonCodeFromText(postContextText, sourceUrl)
        : 'non_culinary_content';
      dropped.push({
        dish,
        reasonCode,
        reason: mapNonRecipeReasonToHebrew(reasonCode),
      });
      continue;
    }

    keptRaw.push(dish);
  }

  // Re-index surviving dishes cleanly
  const kept = keptRaw.map((d, idx) => ({
    ...d,
    dishId: `dish_${idx + 1}`,
    isRecipe: true,
  }));

  const allRejected = kept.length === 0 && dropped.length > 0;
  return {
    kept,
    dropped,
    allRejected,
    primaryReasonCode: allRejected ? dropped[0].reasonCode : undefined,
    primaryReason: allRejected ? dropped[0].reason : undefined,
  };
}

export class LlmParserService {
  /**
   * Parses raw extracted social media text / transcript into canonical StructuredRecipe.
   * Outputs all content in clear Hebrew and strictly adheres to hallucination prevention rules (unknown amount/duration => null).
   */
  public async parseToRecipe(raw: RawMediaContent, options?: ParseRecipeOptions): Promise<StructuredRecipe> {
    const recipes = await this.parseToRecipes(raw, options);
    return recipes[0];
  }

  /**
   * Parses raw extracted social media text / transcript or carousel images into canonical StructuredRecipes.
   * Supports multi-recipe posts (e.g. carousels with multiple distinct recipes).
   * Outputs all content in clear Hebrew and strictly adheres to hallucination prevention rules.
   */
  public async parseToRecipes(raw: RawMediaContent, options?: ParseRecipeOptions): Promise<StructuredRecipe[]> {
    console.log(`[LLM_PARSER] Initiating structured recipe parsing for platform: ${raw.platform} with Hebrew normalization`);

    // Pre-LLM deterministic plausibility gate: reject obvious non-recipe inputs
    // (empty pages, login walls, fitness/stretches, skincare/hair, gardening, product pages, plain shopping lists)
    // before spending LLM tokens or charging quota.
    const preCheck = classifyRecipePlausibility(raw);
    if (preCheck.verdict === 'not_a_recipe') {
      throw new NonRecipeContentError(
        preCheck.reasonCode || 'non_culinary_content',
        preCheck.subMessage || mapNonRecipeReasonToHebrew('non_culinary_content'),
        preCheck.message || NOT_A_RECIPE_PRIMARY_MESSAGE
      );
    }

    const combinedText = `${raw.captionText} ${raw.audioTranscript || ''}`.trim();
    const geminiKey = process.env.GEMINI_API_KEY;
    const openaiKey = process.env.OPENAI_API_KEY;

    if (process.env.NODE_ENV === 'test') {
      console.log(`[LLM_PARSER] Running local deterministic Hebrew structured recipe engine for unit tests.`);
      const single = this.deterministicHebrewParse(raw, combinedText);
      const testValidation = StructuredRecipeSchema.safeParse({
        ...single,
        sourceUrl: raw.sourceUrl ? single.sourceUrl : ''
      });
      if (!testValidation.success) {
        console.error(`[LLM_PARSER] Test-mode schema validation failed:`, testValidation.error.format());
        throw new Error(`LLM output did not match canonical recipe schema: ${testValidation.error.message}`);
      }
      const processed = this.postProcessRecipe(testValidation.data);
      const postCheck = classifyRecipePlausibility({ recipe: processed, raw });
      if (postCheck.verdict === 'not_a_recipe') {
        throw new NonRecipeContentError(
          postCheck.reasonCode || 'non_culinary_content',
          postCheck.subMessage || mapNonRecipeReasonToHebrew('non_culinary_content'),
          postCheck.message || NOT_A_RECIPE_PRIMARY_MESSAGE
        );
      }
      if (postCheck.verdict === 'unsure' && !options?.confirmSaveAnyway) {
        throw new UncertainRecipeError(
          postCheck.subMessage || 'התוכן חלקי או גבולי — לא בטוח שזה מתכון מלא',
          processed,
          postCheck.message || UNCERTAIN_RECIPE_PRIMARY_MESSAGE
        );
      }
      return [processed];
    }

    // 1. If post contains carousel slides from Instagram or social media:
    if (raw.carouselImages && raw.carouselImages.length > 0 && geminiKey) {
      try {
        console.log(`[LLM_PARSER] Detected carousel images (${raw.carouselImages.length} slides). Trying Multimodal Vision extraction...`);
        const carouselRecipes = await this.callGeminiVisionCarousel(geminiKey, raw);
        if (carouselRecipes && carouselRecipes.length > 0) {
          console.log(`[LLM_PARSER] Successfully extracted ${carouselRecipes.length} recipes from carousel images!`);
          const processedCarousel = carouselRecipes.map((r) => this.postProcessRecipe(r));
          const plausibleCarousel = processedCarousel.filter((r) => {
            const check = classifyRecipePlausibility({ recipe: r, raw });
            return check.verdict !== 'not_a_recipe';
          });
          if (plausibleCarousel.length === 0) {
            const firstCheck = classifyRecipePlausibility({ recipe: processedCarousel[0], raw });
            throw new NonRecipeContentError(
              firstCheck.reasonCode || 'non_culinary_content',
              firstCheck.subMessage || mapNonRecipeReasonToHebrew('non_culinary_content'),
              firstCheck.message || NOT_A_RECIPE_PRIMARY_MESSAGE
            );
          }
          return plausibleCarousel;
        }
      } catch (err: any) {
        if (err instanceof NonRecipeContentError || err instanceof UncertainRecipeError) {
          throw err;
        }
        console.warn(`[LLM_PARSER] Carousel Vision extraction error: ${err.message}`);
        // If caption text is also empty/short or only mentions carousel slides, rethrow the error
        if (!combinedText || combinedText.length < 35 || combinedText.includes('מתכון מתמונות קרוסלה')) {
          throw err;
        }
      }
    }

    // 2. Fallback / Standard single text (or uploaded screenshot) parsing
    // P3: Stage 2 runs with 1 automatic retry on transient timeout/abort/5xx errors before failing.
    let recipe!: StructuredRecipe;
    let llmVerdict: boolean | 'unsure' | undefined;
    let llmReason = '';
    if (geminiKey || openaiKey) {
      const stage2StartedAt = Date.now();
      const maxStage2Attempts = 2;
      const modeLabel = raw.sourceType || (raw.sourceUrl ? 'url' : (raw.inlineImageBase64 ? 'image' : 'text'));

      for (let attempt = 1; attempt <= maxStage2Attempts; attempt++) {
        const attemptStartedAt = Date.now();
        try {
          console.log(
            `[LLM_PARSER] Stage 2 parse attempt ${attempt}/${maxStage2Attempts} | provider=${geminiKey ? 'gemini' : 'openai'} mode=${modeLabel} platform=${raw.platform}`
          );
          if (geminiKey) {
            const geminiOut = await this.callGeminiApi(geminiKey, raw, combinedText, undefined, {
              attempt,
              perModelTimeoutMs: 14000,
              attemptBudgetMs: 28000,
            });
            recipe = geminiOut;
            llmVerdict = (geminiOut as any).__llmVerdict;
            llmReason = (geminiOut as any).__llmReason || '';
          } else {
            recipe = await this.callOpenAiApi(openaiKey!, raw, combinedText);
          }
          break;
        } catch (err: any) {
          if (err instanceof NonRecipeContentError || err instanceof UncertainRecipeError) {
            throw err;
          }
          const elapsedMs = Date.now() - attemptStartedAt;
          const totalElapsedMs = Date.now() - stage2StartedAt;
          const timeoutCause = this.classifyLlmFailureCause(err);
          const canRetry = attempt < maxStage2Attempts && this.isTransientLlmError(err);
          console.error(
            `[LLM_PARSER] Stage 2 parse failed | attempt=${attempt}/${maxStage2Attempts} elapsedMs=${elapsedMs} totalElapsedMs=${totalElapsedMs} errName=${err?.name || 'Error'} cause=${timeoutCause} retryable=${canRetry} message=${err?.message || String(err)}`
          );
          if (!canRetry) {
            throw err;
          }
          await new Promise((resolve) => setTimeout(resolve, 600));
        }
      }

      // P1 Validation Pass: check Hebrew word order, ingredient quantity completeness, difficulty/time sanity.
      // Only run optional polish retry if we still have fast latency budget (< 20s elapsed).
      if (geminiKey && llmVerdict !== 'unsure') {
        const validationErrors = this.validateRecipeQuality(recipe, raw);
        const stage2ElapsedMs = Date.now() - stage2StartedAt;
        if (validationErrors.length > 0 && stage2ElapsedMs < 20000) {
          console.warn(
            `[LLM_PARSER] P1 Validation caught ${validationErrors.length} issue(s) at ${stage2ElapsedMs}ms; running 1 bounded polish retry:`,
            validationErrors
          );
          try {
            const retried = await this.callGeminiApi(geminiKey, raw, combinedText, validationErrors, {
              attempt: 2,
              perModelTimeoutMs: 11000,
              attemptBudgetMs: 13000,
            });
            const retryErrors = this.validateRecipeQuality(retried, raw);
            if (retryErrors.length < validationErrors.length) {
              recipe = retried;
              llmVerdict = (retried as any).__llmVerdict;
              llmReason = (retried as any).__llmReason || '';
            }
          } catch (retryErr: any) {
            if (retryErr instanceof NonRecipeContentError) {
              throw retryErr;
            }
            console.warn(`[LLM_PARSER] Validation retry skipped due to error: ${retryErr.message}`);
          }
        }
      }
    } else {
      throw new Error(
        'מפתח ה-AI אינו מוגדר בסביבת השרת (Vercel).\n' +
        'יש להגדיר את GEMINI_API_KEY במשתני הסביבה (Environment Variables) של הפרויקט ב-Vercel.'
      );
    }

    // Strip internal verdict metadata before Zod schema validation
    delete (recipe as any).__llmVerdict;
    delete (recipe as any).__llmReason;

    // Normalize sourceUrl before canonical schema validation:
    // text/image extractions have no sourceUrl and must store empty string ''
    const rawSource = typeof raw.sourceUrl === 'string' ? raw.sourceUrl.trim() : '';
    const candidateSource = typeof recipe.sourceUrl === 'string' ? recipe.sourceUrl.trim() : '';
    recipe.sourceUrl = rawSource
      ? (/^https?:\/\//i.test(candidateSource) ? candidateSource : rawSource)
      : '';

    // Validate using canonical Zod schema
    const validationResult = StructuredRecipeSchema.safeParse(recipe);
    if (!validationResult.success) {
      console.error(`[LLM_PARSER] Schema validation failed:`, validationResult.error.format());
      throw new Error(`LLM output did not match canonical recipe schema: ${validationResult.error.message}`);
    }

    const finalRecipe = this.postProcessRecipe(validationResult.data);

    // Post-LLM hard safety net: even if the LLM hallucinated a recipe out of stretches/skincare/non-food,
    // reject with HTTP 422 NOT_A_RECIPE or pause for user confirmation when verdict === 'unsure'.
    const postCheck = classifyRecipePlausibility({
      recipe: finalRecipe,
      raw,
      llmVerdict,
      llmReason,
    });
    if (postCheck.verdict === 'not_a_recipe') {
      throw new NonRecipeContentError(
        postCheck.reasonCode || 'non_culinary_content',
        postCheck.subMessage || mapNonRecipeReasonToHebrew('non_culinary_content'),
        postCheck.message || NOT_A_RECIPE_PRIMARY_MESSAGE
      );
    }
    if (postCheck.verdict === 'unsure' && !options?.confirmSaveAnyway) {
      throw new UncertainRecipeError(
        postCheck.subMessage || llmReason || 'התוכן חלקי או גבולי — לא בטוח שזה מתכון מלא',
        finalRecipe,
        postCheck.message || UNCERTAIN_RECIPE_PRIMARY_MESSAGE
      );
    }

    console.log(`[LLM_PARSER] Recipe successfully parsed in Hebrew: "${finalRecipe.title}" with ${finalRecipe.ingredients.length} ingredients.`);
    return [finalRecipe];
  }

  private async fetchImageAsInlinePart(url: string, timeoutMs = 7000): Promise<{ mimeType: string; data: string } | null> {
    if (!url || !url.startsWith('http')) return null;
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          'Referer': 'https://www.instagram.com/'
        },
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
      if (!contentType.startsWith('image/')) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 8 * 1024 * 1024) return null;
      return { mimeType: contentType, data: buf.toString('base64') };
    } catch {
      return null;
    }
  }

  private async callGeminiJson(
    apiKey: string,
    parts: any[],
    timeoutMs = 20000,
    options?: { preferFast?: boolean; totalBudgetMs?: number; preResolvedModels?: string[] }
  ): Promise<any> {
    const resolved = options?.preResolvedModels || (await resolveGeminiModelsToTry(apiKey));
    const envModels = new Set(parseEnvGeminiModels().map((m) => m.toLowerCase()));
    const modelsToTry = options?.preferFast
      ? [...resolved].sort((a, b) => {
          const aEnv = envModels.has(a.toLowerCase()) ? 1 : 0;
          const bEnv = envModels.has(b.toLowerCase()) ? 1 : 0;
          if (aEnv !== bEnv) return bEnv - aEnv;
          const aFast = /lite|2\.0-flash/i.test(a) ? 1 : 0;
          const bFast = /lite|2\.0-flash/i.test(b) ? 1 : 0;
          return bFast - aFast;
        })
      : resolved;

    const startedAt = Date.now();
    const totalBudgetMs = options?.totalBudgetMs ?? Math.max(timeoutMs + 8000, 26000);
    let lastError: Error | null = null;

    for (let idx = 0; idx < modelsToTry.length; idx++) {
      const model = modelsToTry[idx];
      const elapsedMs = Date.now() - startedAt;
      const remainingBudgetMs = totalBudgetMs - elapsedMs;
      if (idx > 0 && remainingBudgetMs < 3500) {
        break;
      }
      const perModelTimeout = Math.max(
        3500,
        Math.min(idx === 0 ? timeoutMs : Math.min(timeoutMs, 8000), remainingBudgetMs)
      );
      try {
        const generationConfig: Record<string, any> = { responseMimeType: 'application/json' };
        if (shouldDisableThinkingForModel(model)) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig
          }),
          signal: AbortSignal.timeout(perModelTimeout)
        });
        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`Gemini ${model} HTTP ${res.status}: ${errText}`);
        }
        const data = (await res.json()) as any;
        const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawJson) {
          throw new Error(`Gemini ${model} returned empty response`);
        }
        const cleanedJson = rawJson.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
        return this.safeJsonParse(cleanedJson);
      } catch (err: any) {
        console.warn(`[LLM_PARSER] Gemini JSON model ${model} failed: ${err.message}`);
        lastError = err;
        if (
          err.name === 'TimeoutError' ||
          err.name === 'AbortError' ||
          (err.message && (
            err.message.includes('timeout') ||
            err.message.includes('503') ||
            err.message.includes('404') ||
            err.message.includes('429') ||
            err.message.includes('high demand')
          ))
        ) {
          continue;
        }
        throw err;
      }
    }
    throw lastError || new Error('כל ניסיונות הפנייה למודל Gemini נכשלו.');
  }

  /**
   * Discovers whether a carousel or list post contains multiple distinct dishes.
   * Scans each carousel slide's actual image asset with Gemini Vision in parallel batches,
   * and falls back to caption/cover parsing if slide assets cannot be fetched.
   */
  public async discoverMultiDishes(raw: RawMediaContent): Promise<MultiDishDiscoveryResult> {
    const defaultGroupLabel = this.deriveCarouselGroupLabel(raw);

    const notRecipePrimaryMsg = raw.sourceUrl ? NOT_A_RECIPE_LINK_MESSAGE : NOT_A_RECIPE_PRIMARY_MESSAGE;

    // Pre-LLM plausibility gate for carousel / multi-dish discovery
    const preCheck = classifyRecipePlausibility(raw);
    if (preCheck.verdict === 'not_a_recipe') {
      throw new NonRecipeContentError(
        preCheck.reasonCode || 'non_culinary_content',
        preCheck.subMessage || mapNonRecipeReasonToHebrew('non_culinary_content'),
        notRecipePrimaryMsg
      );
    }

    if (process.env.NODE_ENV === 'test') {
      if (raw.isCarousel || raw.isListPost) {
        const count = Math.max(2, Math.min(raw.listDishCountHint || raw.carouselSlides?.length || 2, 12));
        const sampleAsadoTitles = [
          'אסאדו עסיסי בתנור ביין אדום',
          'אסאדו מפורק בלחמנייה רכה',
          'אסאדו צלוי בסילאן ושום',
          'תבשיל אסאדו וירקות שורש',
          'אסאדו מעושן בברביקיו ביתי',
          'אסאדו בבישול ארוך עם בירה כהה',
          'טאקו אסאדו מפורק עם סלסה',
          'אסאדו אסייתי בזיגוג טריאקי וג׳ינג׳ר',
          'אסאדו בקדירה עם תפוחי אדמה ובטטה',
          'פסטה רחבה בראגו אסאדו',
          'אסאדו בסגנון ארגנטינאי עם צ׳ימיצ׳ורי',
          'אסאדו חגיגי עם פטריות וערמונים',
        ];
        const dishes: DiscoveredDish[] = Array.from({ length: count }, (_, idx) => {
          const slide = raw.carouselSlides?.[idx];
          const title = sampleAsadoTitles[idx] || `מנה ${idx + 1} מהפוסט`;
          return {
            dishId: `dish_${idx + 1}`,
            slideIndex: slide?.index || idx + 1,
            title,
            summary: `מתכון ביתי מתוך שקופית ${idx + 1}`,
            imageUrl: slide?.imageUrl || raw.thumbnailUrl,
            videoUrl: slide?.videoUrl,
            slideText: `${title}\nמצרכים: 1.5 ק"ג אסאדו, 2 בצלים, 4 שיני שום, 2 כפות שמן זית, מלח ופלפל.\nהכנה: 1. צורבים את הבשר. 2. מוסיפים תבלינים ונוזלים. 3. אופים 3 שעות עד שמתפרק.`,
            aiCompleted: false,
            isRecipe: true,
          };
        });
        const filteredTest = filterCarouselDishesForRecipes(dishes, {
          groupLabel: defaultGroupLabel,
          captionText: raw.captionText,
          sourceUrl: raw.sourceUrl,
        });
        if (filteredTest.allRejected) {
          throw new NonRecipeContentError(
            filteredTest.primaryReasonCode || 'non_culinary_content',
            filteredTest.primaryReason || mapNonRecipeReasonToHebrew('non_culinary_content'),
            notRecipePrimaryMsg
          );
        }
        return { isMultiDish: filteredTest.kept.length > 1, groupLabel: defaultGroupLabel, dishes: filteredTest.kept };
      }
      return { isMultiDish: false, groupLabel: defaultGroupLabel, dishes: [] };
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      return { isMultiDish: false, groupLabel: defaultGroupLabel, dishes: [] };
    }

    const slides: CarouselSlide[] = (raw.carouselSlides && raw.carouselSlides.length > 0)
      ? raw.carouselSlides.slice(0, 20)
      : (raw.carouselImages || []).slice(0, 20).map((url, idx) => ({ index: idx + 1, imageUrl: url }));

    let discovered: DiscoveredDish[] = [];
    let groupLabel = defaultGroupLabel;

    // Step 1: Download slide images in parallel and scan with Gemini Vision in batches of 6
    if (slides.length > 0) {
      const downloadedSlides = (await Promise.all(
        slides.map(async (slide) => {
          const inline = slide.imageUrl ? await this.fetchImageAsInlinePart(slide.imageUrl, 7000) : null;
          return { slide, inline };
        })
      )).filter((item) => item.inline !== null);

      if (downloadedSlides.length > 0) {
        const batchSize = 6;
        const batches: typeof downloadedSlides[] = [];
        for (let i = 0; i < downloadedSlides.length; i += batchSize) {
          batches.push(downloadedSlides.slice(i, i + batchSize));
        }

        const batchResults = await Promise.all(
          batches.map(async (batch) => {
            const prompt = `You are SousChef AI inspecting slides from a social media carousel.
Post caption context: ${raw.captionText.slice(0, 600)}

TASK:
Examine EACH attached slide image carefully and read ALL overlaid text (dish title, ingredients, quantities, instructions).
Identify EVERY DISTINCT edible food/drink dish/recipe shown across these slides.
STRICT NON-RECIPE RULES:
1. FIRST check whether these slides actually show edible food/drink recipes. If the slides are NOT food recipes — including fitness/exercise/stretches/mobility/yoga/pilates/neck circles/pelvic circles, skincare/cosmetics/hair care, gardening/plants, product promos, memes, or motivational quotes — return {"isRecipe": false, "nonRecipeReason": "short Hebrew explanation", "singleRecipe": false, "groupLabel": "", "dishes": []}. NEVER convert exercises, stretches, products, or lifestyle tips into dishes!
2. Classify EACH individual slide item with "isRecipe": true | false and "nonRecipeReason": "..." when false. If a slide is a non-food slide (exercise, promo, skincare, cover/outro/CTA), set "isRecipe": false or omit it.
3. If all slides together show only ONE single food recipe (e.g., slide 1 = dish photo, slide 2 = ingredients, slide 3 = steps), return {"isRecipe": true, "singleRecipe": true, "groupLabel": "...", "dishes": []}.
4. If each slide (or multiple slides) presents DIFFERENT food dishes (e.g., "12 ways to make asado"), return an entry for EACH distinct food dish with:
   - "isRecipe": true
   - "slideIndex": exact slide number where this dish appears
   - "title": exact food dish name in fluent Hebrew (from the slide's overlaid title)
   - "summary": concise 1-line Hebrew summary (max 12 words)
   - "slideText": ALL ingredients, quantities, and steps readable from that slide's overlaid text (keep faithful to the slide!)
   - "hasFullRecipe": true if both ingredients and steps are visible on the slide, false if quantities/steps are missing and will need AI completion.
   - "imageBox": when MORE THAN ONE dish appears on the SAME slide, provide the tight normalized bounding box {"x": 0..1, "y": 0..1, "w": 0..1, "h": 0..1} around ONLY THIS dish's photo/visual panel (excluding the other dish and the other dish's title!). If only ONE dish is on that slide, or no clean photo box exists for this dish, set "imageBox": null.
5. If ONE slide contains 2 or more distinct food dishes, output a SEPARATE object for each dish using the same slideIndex and each dish's own non-overlapping "imageBox".

Return strict JSON:
{
  "isRecipe": true,
  "nonRecipeReason": "",
  "singleRecipe": false,
  "groupLabel": "כותרת קצרה של הפוסט בעברית (למשל: 12 דרכים להכין אסאדו)",
  "dishes": [
    {
      "isRecipe": true,
      "nonRecipeReason": "",
      "slideIndex": 2,
      "title": "שם המנה בעברית",
      "summary": "תיאור קצר בעברית",
      "slideText": "הטקסט המלא שמופיע על השקופית",
      "hasFullRecipe": true,
      "imageBox": { "x": 0.02, "y": 0.05, "w": 0.46, "h": 0.44 }
    }
  ]
}`;
            const parts: any[] = [{ text: prompt }];
            for (const item of batch) {
              parts.push({ text: `--- Slide ${item.slide.index} ---` });
              parts.push({ inlineData: item.inline });
            }
            try {
              const parsed = await this.callGeminiJson(geminiKey, parts, 26000);
              return { parsed, batch };
            } catch (err: any) {
              console.warn(`[LLM_PARSER] Carousel discovery batch failed: ${err.message}`);
              return null;
            }
          })
        );

        const seenTitles = new Set<string>();
        let nonRecipeBatchCount = 0;
        let validBatchCount = 0;
        let lastNonRecipeReason = '';
        for (const res of batchResults) {
          if (!res || !res.parsed) continue;
          validBatchCount++;
          if (res.parsed.isRecipe === false) {
            nonRecipeBatchCount++;
            if (typeof res.parsed.nonRecipeReason === 'string' && res.parsed.nonRecipeReason.trim()) {
              lastNonRecipeReason = res.parsed.nonRecipeReason.trim();
            }
            continue;
          }
          if (typeof res.parsed.groupLabel === 'string' && res.parsed.groupLabel.trim().length > 2) {
            groupLabel = res.parsed.groupLabel.trim();
          }
          if (res.parsed.singleRecipe === true) continue;
          const items = Array.isArray(res.parsed.dishes) ? res.parsed.dishes : [];
          for (const d of items) {
            if (!d || typeof d.title !== 'string' || !d.title.trim()) continue;
            const normTitle = d.title.trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
            if (seenTitles.has(normTitle)) continue;
            seenTitles.add(normTitle);
            const slideIdx = Number(d.slideIndex) || res.batch[0]?.slide.index || (discovered.length + 1);
            const matchingSlide = slides.find((s) => s.index === slideIdx) || res.batch[0]?.slide;
            const validBox = validateNormalizedCropBox(d.imageBox);
            discovered.push({
              dishId: `dish_${discovered.length + 1}`,
              slideIndex: slideIdx,
              title: d.title.trim(),
              summary: typeof d.summary === 'string' ? d.summary.trim() : '',
              imageUrl: matchingSlide?.imageUrl || raw.thumbnailUrl,
              videoUrl: matchingSlide?.videoUrl,
              slideText: typeof d.slideText === 'string' ? d.slideText.trim() : '',
              aiCompleted: d.hasFullRecipe === false,
              cropBox: validBox,
              isRecipe: d.isRecipe === false ? false : true,
              nonRecipeReason: typeof d.nonRecipeReason === 'string' ? d.nonRecipeReason.trim() : undefined,
            });
          }
        }
        if (validBatchCount > 0 && nonRecipeBatchCount === validBatchCount && discovered.length === 0) {
          const reasonCode = inferReasonCodeFromText(`${lastNonRecipeReason}\n${raw.captionText || ''}`, raw.sourceUrl || '');
          throw new NonRecipeContentError(
            reasonCode,
            lastNonRecipeReason || mapNonRecipeReasonToHebrew(reasonCode),
            notRecipePrimaryMsg
          );
        }
      }
    }

    // Step 2: Fallback or gap-fill from caption/cover when slide assets could not be fetched
    // OR when Instagram embed returned fewer slides than the dish count advertised in a list post
    const targetListCount = raw.isListPost && raw.listDishCountHint ? Math.min(raw.listDishCountHint, 15) : 0;
    const needsCaptionListExtraction =
      (discovered.length === 0 && Boolean(raw.isListPost)) ||
      (targetListCount > 1 && discovered.length > 0 && discovered.length < targetListCount && slides.length < targetListCount);

    if (needsCaptionListExtraction) {
      try {
        const existingTitles = discovered.map((d) => d.title);
        const remainingNeeded = targetListCount > 0 ? Math.max(0, targetListCount - discovered.length) : 0;
        const captionPrompt = `You are SousChef AI analyzing a social media multi-item post.
Post title/hint: ${raw.titleHint}
Post caption: ${raw.captionText}
${existingTitles.length > 0 ? `Dishes ALREADY extracted from available slides (${existingTitles.length}):\n- ${existingTitles.join('\n- ')}\n` : ''}
CRITICAL NON-RECIPE GATE:
FIRST check if this post is actually about edible FOOD/DRINK RECIPES. If it is about fitness, exercises, stretches, mobility, yoga, skincare, hair care, products, promos, motivation, or any non-cooking topic, return {"isRecipe": false, "nonRecipeReason": "הסבר קצר בעברית", "groupLabel": "", "dishes": []}. NEVER list exercises or non-food items as dishes!

${remainingNeeded > 0 ? `If and ONLY if this is a genuine food recipe post advertising ${targetListCount} dishes, list the ${remainingNeeded} remaining distinct food dishes.` : 'If and ONLY if this is a genuine multi-dish food post, identify ALL distinct food dishes enumerated or advertised in this post (return empty dishes array if it is just ONE single recipe).'}

Return strict JSON in fluent Hebrew:
{
  "isRecipe": true,
  "nonRecipeReason": "",
  "groupLabel": "כותרת קצרה של הפוסט בעברית",
  "dishes": [
    { "isRecipe": true, "nonRecipeReason": "", "title": "שם המנה בעברית", "summary": "תיאור קצר בעברית (עד 10 מילים)" }
  ]
}`;
        const parts: any[] = [{ text: captionPrompt }];
        if (discovered.length === 0 && raw.thumbnailUrl) {
          const thumbInline = await this.fetchImageAsInlinePart(raw.thumbnailUrl, 5000);
          if (thumbInline) parts.push({ inlineData: thumbInline });
        }
        const parsed = await this.callGeminiJson(geminiKey, parts, 20000);
        if (parsed?.isRecipe === false && discovered.length === 0) {
          const reasonText = typeof parsed.nonRecipeReason === 'string' ? parsed.nonRecipeReason.trim() : '';
          const reasonCode = inferReasonCodeFromText(`${reasonText}\n${raw.captionText || ''}`, raw.sourceUrl || '');
          throw new NonRecipeContentError(
            reasonCode,
            reasonText || mapNonRecipeReasonToHebrew(reasonCode),
            notRecipePrimaryMsg
          );
        }
        if (typeof parsed?.groupLabel === 'string' && parsed.groupLabel.trim().length > 2) {
          groupLabel = parsed.groupLabel.trim();
        }
        const extraDishes = Array.isArray(parsed?.dishes) ? parsed.dishes : [];
        const seenTitles = new Set(discovered.map((d) => d.title.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')));
        for (const d of extraDishes) {
          if (!d || typeof d.title !== 'string' || !d.title.trim()) continue;
          const norm = d.title.trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
          if (seenTitles.has(norm)) continue;
          seenTitles.add(norm);
          const nextIdx = discovered.length + 1;
          discovered.push({
            dishId: `dish_${nextIdx}`,
            slideIndex: nextIdx,
            title: d.title.trim(),
            summary: typeof d.summary === 'string' ? d.summary.trim() : 'הושלם ע"י SousChef AI',
            imageUrl: raw.thumbnailUrl,
            slideText: '',
            aiCompleted: true,
            isRecipe: d.isRecipe === false ? false : true,
            nonRecipeReason: typeof d.nonRecipeReason === 'string' ? d.nonRecipeReason.trim() : undefined,
          });
          if (targetListCount > 0 && discovered.length >= targetListCount) break;
        }
      } catch (err: any) {
        if (err instanceof NonRecipeContentError) {
          throw err;
        }
        console.warn(`[LLM_PARSER] Caption multi-dish fallback warning: ${err.message}`);
      }
    }

    // Step 3: Strict deterministic + LLM-assisted filtering of every discovered slide/dish
    if (discovered.length > 0) {
      const filtered = filterCarouselDishesForRecipes(discovered, {
        groupLabel,
        captionText: raw.captionText,
        sourceUrl: raw.sourceUrl,
      });
      if (filtered.allRejected) {
        const reasonCode = filtered.primaryReasonCode || 'non_culinary_content';
        throw new NonRecipeContentError(
          reasonCode,
          filtered.primaryReason || mapNonRecipeReasonToHebrew(reasonCode),
          notRecipePrimaryMsg
        );
      }
      discovered = filtered.kept;
    }

    // Compute per-slide dish counts so multi-dish slides never reuse the full slide image (FIX 2)
    const slideCounts = new Map<number, number>();
    for (const d of discovered) {
      slideCounts.set(d.slideIndex, (slideCounts.get(d.slideIndex) || 0) + 1);
    }

    // Re-index dishIds cleanly and attach sharedSlideCount
    discovered = discovered.map((d, idx) => ({
      ...d,
      dishId: `dish_${idx + 1}`,
      sharedSlideCount: slideCounts.get(d.slideIndex) || 1,
    }));

    return {
      isMultiDish: discovered.length > 1,
      groupLabel,
      dishes: discovered,
    };
  }

  /**
   * Resolves the proper image URL for a carousel dish:
   * - Single dish on a slide: preserves the slide's real imageUrl (never stock/Unsplash).
   * - Multiple dishes on the same slide: uses a validated crop proxy URL if a valid cropBox exists;
   *   otherwise returns '' so the client renders the consistent neutral placeholder SVG.
   */
  public resolveCarouselDishImageUrl(
    dish: Pick<DiscoveredDish, 'title' | 'summary' | 'imageUrl' | 'cropBox' | 'sharedSlideCount'>,
    tags?: string[]
  ): string {
    const isSharedSlide = (dish.sharedSlideCount || 1) > 1;
    const rawImage = typeof dish.imageUrl === 'string' && dish.imageUrl.startsWith('http') && !isStockPhotoUrl(dish.imageUrl)
      ? dish.imageUrl
      : '';

    if (!isSharedSlide) {
      return rawImage;
    }

    const validBox = validateNormalizedCropBox(dish.cropBox);
    if (validBox && rawImage) {
      return buildCroppedProxyUrl(rawImage, validBox, dish.title, tags?.[0]);
    }

    // Never reuse a full multi-dish slide containing another dish's title and never assign stock photos
    return '';
  }

  /**
   * Extracts a single complete StructuredRecipe for one chosen dish from a carousel or list post.
   * Runs Gemini Vision against THAT dish's own slide image asset when available.
   */
  public async extractSingleDishFromMultiPost(params: {
    sourceUrl: string;
    platform: RecipePlatform;
    groupLabel: string;
    captionText?: string;
    dish: DiscoveredDish;
    totalDishes: number;
    confirmSaveAnyway?: boolean;
  }): Promise<StructuredRecipe> {
    const { sourceUrl, platform, groupLabel, captionText, dish, totalDishes, confirmSaveAnyway } = params;
    const rawStub: RawMediaContent = {
      sourceUrl,
      platform,
      titleHint: dish.title,
      captionText: dish.slideText || captionText || dish.title,
      hasDirectCaption: Boolean(dish.slideText),
      thumbnailUrl: dish.imageUrl,
    };

    const preCheck = classifyRecipePlausibility(rawStub);
    if (preCheck.verdict === 'not_a_recipe') {
      throw new NonRecipeContentError(
        preCheck.reasonCode || 'non_culinary_content',
        preCheck.subMessage || mapNonRecipeReasonToHebrew('non_culinary_content'),
        preCheck.message || NOT_A_RECIPE_PRIMARY_MESSAGE
      );
    }

    if (process.env.NODE_ENV === 'test') {
      const base = this.deterministicHebrewParse(rawStub, `${dish.title}\n${dish.slideText || ''}`);
      base.id = `rec_${Date.now()}_s${dish.slideIndex}_${Math.random().toString(36).substring(2, 6)}`;
      base.title = dish.title;
      base.sourceUrl = sourceUrl;
      base.imageUrl = this.resolveCarouselDishImageUrl(dish, base.tags);
      base.slideIndex = dish.slideIndex;
      base.carouselTotal = totalDishes;
      base.carouselGroupLabel = groupLabel;
      base.aiCompleted = Boolean(dish.aiCompleted);
      if (dish.aiCompleted && !base.description.includes('הושלם ע"י SousChef AI')) {
        base.description = `${base.description ? base.description + ' • ' : ''}הושלם ע"י SousChef AI`;
      }
      const validated = StructuredRecipeSchema.parse(base);
      return this.postProcessRecipe(validated);
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    if (!geminiKey) {
      throw new Error('מפתח ה-AI אינו מוגדר בסביבת השרת.');
    }

    const prompt = `You are SousChef AI extracting ONE specific dish from a multi-dish carousel / list post.
Target dish title: "${dish.title}"
Slide index: ${dish.slideIndex} of ${totalDishes}
Post group title: "${groupLabel}"
${dish.slideText ? `Text read from this slide:\n${dish.slideText}\n` : ''}
${captionText ? `General post caption:\n${captionText.slice(0, 500)}\n` : ''}

CRITICAL RULES:
0. NON-RECIPE GATE: First verify that "${dish.title}" is actually an edible food/drink recipe. If it is NOT a food/drink recipe (e.g. fitness, exercise, stretches, mobility, yoga, skincare, hair care, product promo, meme, or non-cooking content), return ONLY {"isRecipe": false, "nonRecipeReason": "הסבר קצר בעברית"}. NEVER fabricate food ingredients for a non-food item! IMPORTANT: If "${dish.title}" IS a real food dish (e.g. a salad, main dish, dessert) whose slide only lists ingredients or components without preparation steps, it IS a valid recipe — NEVER reject it as a shopping list or return isRecipe: false; instead complete the missing preparation steps per Rule 3 and set "aiCompleted": true.
1. Extract ONLY the recipe for "${dish.title}". Do NOT merge other dishes from the post.
2. Read the attached slide image (if provided) carefully: take the dish name from the slide's overlaid title, and ingredients/quantities/steps from the slide's overlaid text.
3. If the slide lacks exact quantities or full instructions (or no slide image is available), complete the missing quantities/steps accurately using your culinary expertise, set "aiCompleted": true, and include the exact phrase "הושלם ע\"י SousChef AI" in "description".
4. Output ALL fields in natural, fluent Hebrew with proper Hebrew noun-first word order (e.g. "חלמונים גדולים", "שום כתוש").
5. Every core ingredient MUST have a numeric "amount" and Hebrew "unit" (only salt/pepper/garnish may use amount: null, unit: "לפי הטעם").
6. Include realistic prepTimeMinutes, cookTimeMinutes, servings, difficulty ("קל" / "בינוני" / "מתקדם"), and tags.

Return strict JSON:
{
  "isRecipe": true,
  "title": "שם המנה בעברית",
  "description": "תיאור קצר בעברית",
  "aiCompleted": ${dish.aiCompleted ? 'true' : 'false'},
  "difficulty": "בינוני",
  "timeEstimated": false,
  "servings": 4,
  "prepTimeMinutes": 15,
  "cookTimeMinutes": 45,
  "ingredients": [
    { "id": "ing_1", "name": "שם המצרך בעברית", "amount": 500, "unit": "גרם", "category": "meat", "group": null, "originalText": "500 גרם ..." }
  ],
  "instructions": [
    { "stepNumber": 1, "instruction": "הוראות השלב בעברית", "durationMinutes": 10, "tip": null }
  ],
  "tags": ["אסאדו", "בשר"]
}`;

    const parts: any[] = [{ text: prompt }];
    const [inline, preResolvedModels] = await Promise.all([
      dish.imageUrl && !dish.aiCompleted
        ? this.fetchImageAsInlinePart(dish.imageUrl, 5000)
        : Promise.resolve(null),
      resolveGeminiModelsToTry(geminiKey),
    ]);
    if (inline) {
      parts.push({ inlineData: inline });
    }

    const parsed = await this.callGeminiJson(geminiKey, parts, 14000, {
      preferFast: false,
      totalBudgetMs: 22000,
      preResolvedModels,
    });
    if (parsed?.isRecipe === false) {
      const reasonText = typeof parsed.nonRecipeReason === 'string' ? parsed.nonRecipeReason.trim() : '';
      const reasonCode = inferReasonCodeFromText(`${reasonText}\n${dish.title}\n${dish.slideText || ''}`, sourceUrl);
      throw new NonRecipeContentError(
        reasonCode,
        reasonText || mapNonRecipeReasonToHebrew(reasonCode),
        sourceUrl ? NOT_A_RECIPE_LINK_MESSAGE : NOT_A_RECIPE_PRIMARY_MESSAGE
      );
    }
    if (parsed?.error) {
      throw new Error(parsed.error);
    }

    const canonical = this.buildCanonicalRecipe(parsed, rawStub);
    canonical.id = `rec_${Date.now()}_s${dish.slideIndex}_${Math.random().toString(36).substring(2, 6)}`;
    canonical.sourceUrl = sourceUrl;
    canonical.slideIndex = dish.slideIndex;
    canonical.carouselTotal = totalDishes;
    canonical.carouselGroupLabel = groupLabel;
    canonical.aiCompleted = Boolean(parsed.aiCompleted || dish.aiCompleted);
    canonical.imageUrl = this.resolveCarouselDishImageUrl(dish, canonical.tags);
    if (canonical.aiCompleted && !canonical.description.includes('הושלם ע"י SousChef AI')) {
      canonical.description = canonical.description
        ? `${canonical.description} • הושלם ע"י SousChef AI`
        : 'הושלם ע"י SousChef AI';
    }

    const validation = StructuredRecipeSchema.safeParse(canonical);
    if (!validation.success) {
      throw new Error(`LLM output did not match canonical recipe schema: ${validation.error.message}`);
    }
    const processed = this.postProcessRecipe(validation.data);
    const postCheck = classifyRecipePlausibility({ recipe: processed, raw: rawStub });
    if (postCheck.verdict === 'not_a_recipe') {
      throw new NonRecipeContentError(
        postCheck.reasonCode || 'non_culinary_content',
        postCheck.subMessage || mapNonRecipeReasonToHebrew('non_culinary_content'),
        postCheck.message || NOT_A_RECIPE_PRIMARY_MESSAGE
      );
    }
    if (postCheck.verdict === 'unsure' && !confirmSaveAnyway) {
      throw new UncertainRecipeError(
        postCheck.subMessage || 'התוכן חלקי או גבולי — לא בטוח שזה מתכון מלא',
        processed,
        postCheck.message || UNCERTAIN_RECIPE_PRIMARY_MESSAGE
      );
    }
    return processed;
  }

  private deriveCarouselGroupLabel(raw: RawMediaContent): string {
    const firstLine = (raw.captionText || '').split('\n').map((l) => l.trim()).find((l) => l.length >= 6);
    if (firstLine) {
      const trimmed = firstLine.replace(/[#@]\S+/g, '').trim();
      if (trimmed.length > 55) return trimmed.slice(0, 52).trim() + '...';
      if (trimmed.length >= 6) return trimmed;
    }
    if (raw.titleHint && !raw.titleHint.startsWith('מתכון מ-')) {
      return raw.titleHint.slice(0, 55).trim();
    }
    return 'מתכוני קרוסלה';
  }

  private async callGeminiVisionCarousel(apiKey: string, raw: RawMediaContent): Promise<StructuredRecipe[]> {
    const slides = (raw.carouselImages || []).slice(0, 12);
    if (slides.length === 0) return [];

    console.log(`[LLM_PARSER] Downloading ${slides.length} carousel slides in parallel for Gemini Vision...`);
    const downloadPromises = slides.map(async (url, idx) => {
      const inline = await this.fetchImageAsInlinePart(url, 7000);
      if (!inline) {
        console.warn(`[LLM_PARSER] Failed downloading slide ${idx + 1}`);
        return null;
      }
      return {
        slideIdx: idx + 1,
        url,
        part: {
          inlineData: {
            mimeType: inline.mimeType,
            data: inline.data
          }
        }
      };
    });

    const downloaded = (await Promise.all(downloadPromises)).filter((item): item is NonNullable<typeof item> => item !== null);
    if (downloaded.length === 0) {
      throw new Error('לא ניתן היה להוריד את תמונות הקרוסלה מהרשת החברתית.');
    }

    const promptText = `You are an expert culinary assistant.
Analyze these images from an Instagram carousel post.
Some images might be cover images, decorative, author photos, or tips.
Identify each DISTINCT recipe present in the images.
For EACH recipe found, extract a structured recipe in fluent Hebrew.
CRITICAL RULES:
1. Output ALL recipe fields (title, description, ingredients names, instructions, tags) in natural, fluent Hebrew.
2. If an ingredient quantity or unit is not specified, set amount: null and unit: null. DO NOT invent or hallucinate measurements.
3. If cooking or prep duration is not specified, set to null/undefined.
4. Group ingredients under sub-headers ("group"): If the recipe divides ingredients into sections/parts (e.g. "לרוטב", "לקרסט", "לבצק", "למילוי", "לציפוי", "להגשה"), set the "group" field on each ingredient to that Hebrew section title (without trailing colon). If there are no sub-sections, set "group": null.
5. If the images are NOT edible food/drink recipes (e.g. fitness/stretches/workout, skincare/cosmetics/hair care, gardening, product promo, motivational quotes, or no ingredients/steps at all), return a JSON object: {"isRecipe": false, "nonRecipeReason": "הסבר קצר בעברית"}
6. For mixed carousels, include ONLY genuine edible food/drink recipes and set "isRecipe": true on each recipe object (set "isRecipe": false and omit any non-food/promo/fitness slide).

Return a JSON array of recipes in the following format:
[
  {
    "isRecipe": true,
    "title": "שם המתכון בעברית",
    "description": "תיאור קצר בעברית",
    "servings": 4,
    "prepTimeMinutes": 10,
    "cookTimeMinutes": 20,
    "ingredients": [
      { "id": "ing_1", "name": "שם המצרך בעברית", "amount": 2, "unit": "כוסות", "category": "produce", "group": "לרוטב", "originalText": "2 כוסות קמח" }
    ],
    "instructions": [
      { "stepNumber": 1, "instruction": "הוראות השלב בעברית", "durationMinutes": 5, "tip": null }
    ],
    "tags": ["מרק", "חורף"]
  }
]`;

    const parts: any[] = [{ text: promptText }];
    for (const item of downloaded) {
      parts.push({ text: `--- תמונה מספר ${item.slideIdx} ---` });
      parts.push(item.part);
    }

    const modelsToTry = await resolveGeminiModelsToTry(apiKey);

    let lastError: Error | null = null;
    for (const model of modelsToTry) {
      try {
        console.log(`[LLM_PARSER] Calling Gemini Vision model: ${model}...`);
        const generationConfig: Record<string, any> = { responseMimeType: 'application/json' };
        if (shouldDisableThinkingForModel(model)) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig
          }),
          signal: AbortSignal.timeout(28000)
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`Gemini Vision ${model} HTTP ${res.status}: ${errText}`);
        }

        const data = (await res.json()) as any;
        const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawJson) {
          throw new Error(`Gemini Vision ${model} returned empty response`);
        }

        const cleanedJson = rawJson.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
        const parsed = this.safeJsonParse(cleanedJson);

        if (parsed && parsed.isRecipe === false) {
          const reasonText = typeof parsed.nonRecipeReason === 'string' ? parsed.nonRecipeReason.trim() : '';
          const reasonCode = inferReasonCodeFromText(`${reasonText}\n${raw.captionText || ''}`, raw.sourceUrl || '');
          throw new NonRecipeContentError(
            reasonCode,
            reasonText || mapNonRecipeReasonToHebrew(reasonCode),
            NOT_A_RECIPE_PRIMARY_MESSAGE
          );
        }

        if (parsed && parsed.error && (!Array.isArray(parsed) || parsed.length === 0)) {
          throw new NonRecipeContentError('missing_recipe_structure', String(parsed.error), NOT_A_RECIPE_PRIMARY_MESSAGE);
        }

        const recipeArray = Array.isArray(parsed) ? parsed : (parsed.recipes && Array.isArray(parsed.recipes) ? parsed.recipes : [parsed]);
        const validRecipes: StructuredRecipe[] = [];

        for (let idx = 0; idx < recipeArray.length; idx++) {
          const item = recipeArray[idx];
          if (!item || item.isRecipe === false || !item.title) continue;
          const canonical = this.buildCanonicalRecipe(item, raw);
          canonical.id = `rec_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`;
          if (downloaded[idx]?.url && !isStockPhotoUrl(downloaded[idx].url)) {
            canonical.imageUrl = downloaded[idx].url;
          } else {
            canonical.imageUrl = '';
          }
          const validation = StructuredRecipeSchema.safeParse(canonical);
          if (validation.success) {
            validRecipes.push(validation.data);
          }
        }

        if (validRecipes.length === 0) {
          throw new NonRecipeContentError('missing_recipe_structure', 'לא נמצאו מצרכים או הוראות הכנה בתמונות הפוסט', NOT_A_RECIPE_PRIMARY_MESSAGE);
        }

        return validRecipes;
      } catch (err: any) {
        console.warn(`[LLM_PARSER] Gemini Vision model ${model} attempt failed: ${err.message}`);
        lastError = err;
        if (
          err.name === 'TimeoutError' ||
          err.name === 'AbortError' ||
          (err.message && (
            err.message.includes('timeout') ||
            err.message.includes('503') ||
            err.message.includes('404') ||
            err.message.includes('429')
          ))
        ) {
          continue;
        }
        throw err;
      }
    }

    throw lastError || new Error('חילוץ המתכונים מתמונות הקרוסלה נכשל.');
  }

  /**
   * Deterministic + LLM-backed smart collection suggester (Part 3).
   * Strictly picks ONLY from existing collection names; NEVER invents new collection names.
   */
  public suggestCollectionsFromRecipe(
    recipe: Pick<StructuredRecipe, 'title' | 'description' | 'tags' | 'totalTimeMinutes' | 'category'>,
    availableCollections: Array<{ id?: string; name: string; subtitle?: string | null }>
  ): string[] {
    if (!Array.isArray(availableCollections) || availableCollections.length === 0) return [];
    const haystack = [
      recipe.title || '',
      recipe.description || '',
      recipe.category || '',
      ...(Array.isArray(recipe.tags) ? recipe.tags : []),
    ].join(' ').toLowerCase();

    const matched: string[] = [];
    const keywordRules: Array<{ colPattern: RegExp; recipePattern: RegExp }> = [
      { colPattern: /20\s*דקות|מהיר/, recipePattern: /מהיר|פשוט|15\s*דק|20\s*דק/ },
      { colPattern: /קלילים|ירוקים|בריאות|אשתי היקרה/, recipePattern: /סלט|ירוק|בריא|קליל|ירקות|טבעוני|דיאט/ },
      { colPattern: /אש בוערת|גריל|עשן/, recipePattern: /על האש|גריל|מנגל|אסאדו|סטייק|קבב|עישון|ברביקיו/ },
      { colPattern: /מאפייה|לחם|בצק/, recipePattern: /בצק|לחם|חלה|פוקאצ|פיצה|שמרים|מאפה|בורקס/ },
      { colPattern: /קינוחים|נרדמו/, recipePattern: /עוגה|עוגיות|קינוח|שוקולד|מוס|טירמיסו|מתוק|גלידה|פנקייק/ },
      { colPattern: /שבת/, recipePattern: /שבת|חלה|חמין|תבשיל|קדירה|צלי|חגיגי|דגים חריפים/ },
      { colPattern: /ילדים/, recipePattern: /ילדים|שניצל|פסטה|פיצה|פנקייק|קציצות|פתיתים/ },
      { colPattern: /רוח ביתי|סבתא/, recipePattern: /מרק|תבשיל|קציצות|ממולאים|ביתי|סבתא|קוסקוס/ },
      { colPattern: /אורחים|מסעדה/, recipePattern: /חגיגי|אורחים|מסעדה|ריזוטו|קרפצ|פילה|סלמון/ },
    ];

    for (const col of availableCollections) {
      const colText = `${col.name || ''} ${col.subtitle || ''}`.toLowerCase();
      if (!col.name) continue;
      // Time-based check for "20 דקות"
      if (/20\s*דקות/.test(colText) && typeof recipe.totalTimeMinutes === 'number' && recipe.totalTimeMinutes > 0 && recipe.totalTimeMinutes <= 25) {
        if (!matched.includes(col.name)) matched.push(col.name);
        continue;
      }
      for (const rule of keywordRules) {
        if (rule.colPattern.test(colText) && rule.recipePattern.test(haystack)) {
          if (!matched.includes(col.name)) matched.push(col.name);
          break;
        }
      }
      if (matched.length >= 2) break;
    }
    return matched;
  }

  private isTransientLlmError(err: any): boolean {
    if (!err) return false;
    if (err instanceof NonRecipeContentError || err instanceof UncertainRecipeError) return false;
    const name = String(err.name || '');
    const code = String(err.code || '');
    const msg = String(err.message || '');
    if (name === 'TimeoutError' || name === 'AbortError') return true;
    if (code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'UND_ERR_CONNECT_TIMEOUT') return true;
    if (err instanceof SyntaxError) return true;
    return /timeout|timed out|aborted|HTTP 5\d\d|500|502|503|504|429|high demand|overloaded|fetch failed|network|socket|ECONNRESET|ETIMEDOUT|returned empty response|Unexpected end of JSON/i.test(msg);
  }

  private classifyLlmFailureCause(err: any): string {
    if (!err) return 'unknown';
    const name = String(err.name || '');
    const msg = String(err.message || '');
    if (name === 'TimeoutError' || /timed out|timeout|ETIMEDOUT/i.test(msg)) return 'model_request_timeout';
    if (name === 'AbortError' || /abort/i.test(msg)) return 'signal_aborted';
    if (/HTTP 5\d\d|\b50[0234]\b/i.test(msg)) return 'upstream_5xx';
    if (/\b429\b|high demand|overloaded/i.test(msg)) return 'rate_limit_or_overload';
    if (/\b404\b/i.test(msg)) return 'model_not_found_404';
    if (/fetch failed|ECONNRESET|network|socket/i.test(msg)) return 'network_error';
    if (err instanceof SyntaxError || /returned empty response|JSON/i.test(msg)) return 'empty_or_invalid_json';
    return 'non_retryable_error';
  }

  private async callGeminiApi(
    apiKey: string,
    raw: RawMediaContent,
    text: string,
    validationFeedback?: string[],
    options?: { attempt?: number; perModelTimeoutMs?: number; attemptBudgetMs?: number }
  ): Promise<StructuredRecipe> {
    const attemptNum = options?.attempt ?? 1;
    const perModelTimeoutMs = options?.perModelTimeoutMs ?? 24000;
    const attemptBudgetMs = options?.attemptBudgetMs ?? 38000;
    const attemptStartedAt = Date.now();
    const feedbackSection = (validationFeedback && validationFeedback.length > 0)
      ? `\n\nIMPORTANT VALIDATION FIXES REQUIRED FROM PREVIOUS ATTEMPT:\n- ${validationFeedback.join('\n- ')}\nPlease fix ALL of the issues listed above in your output.`
      : '';

    const prompt = `You are an expert culinary AI assistant (SousChef AI).
Analyze the following social media cooking video text/transcript (and image if attached) and extract the recipe into structured JSON.
CRITICAL RULES:
1. Output ALL recipe fields (title, description, ingredients names, group, instructions, tags) in natural, fluent Hebrew.
2. NATURAL HEBREW WORD ORDER (STRICT): Always write ingredient names in natural Hebrew noun-first, adjective-after order! NEVER translate English adjective+noun literally.
   - Example: "4 large egg yolks" -> amount: 4, unit: "יחידות", name: "חלמונים גדולים" (NEVER "גדולים חלמונים").
   - Example: "freshly chopped parsley" -> name: "פטרוזיליה קצוצה טרייה" (NEVER "טרייה קצוצה פטרוזיליה").
   - Example: "crushed garlic" -> name: "שום כתוש" (NEVER "כתוש שום").
3. INGREDIENT QUANTITY COMPLETENESS (STRICT):
   - Every core ingredient MUST have a numeric "amount" and a Hebrew "unit" (e.g. amount: 400, unit: "גרם"; amount: 4, unit: "יחידות"; amount: 2, unit: "כפות"). Recover exact amounts from the transcript/caption/context.
   - ONLY when the source genuinely gives no quantity (e.g. salt, black pepper, garnish, oil for frying), set "amount": null and "unit": "לפי הטעם" (NEVER leave both amount and unit null!).
4. EXACT TIMES & CALIBRATED DIFFICULTY:
   - Preserve exact prepTimeMinutes and cookTimeMinutes stated in the source; NEVER inflate or round them up.
   - If the source does NOT state prep/cook times, provide a realistic conservative estimate and set "timeEstimated": true; otherwise set "timeEstimated": false.
   - Set "difficulty" accurately: "קל" for everyday dishes <= 5-6 steps with standard techniques (like pasta carbonara, shakshuka, salads), "בינוני" for multi-stage dishes, "מתקדם" only for complex pastry/butchery/long-fermentation recipes.
5. Group ingredients by sub-headers ("group"):
   - If the recipe has distinct sections or sub-headers in the description (for example: "לרוטב:", "לקרסט:", "לבצק:", "למילוי:", "לציפוי:", "לסלט:", "להגשה:"), assign each ingredient its Hebrew section name in "group" WITHOUT a trailing colon (e.g., "לרוטב", "לקרסט").
   - Never output a sub-header title itself (like "לרוטב:") as an ingredient item; always put it in the "group" property of the ingredients belonging to that section.
   - If all ingredients belong to a single main list with no sub-sections, set "group": null.
6. Handling "Recipe in Comments" ("מתכון בתגובות" / "המתכון בתגובות") or Dish Summary Captions:
   - On Instagram/TikTok, creators often write a description of the dish and its components in the caption while Instagram blocks anonymous access to the comments.
   - If the text clearly identifies a specific food dish and its key components/flavors (or mentions "מתכון בתגובות" / "המתכון בתגובות" / "recipe in comments"), DO NOT return an error! Instead, use all ingredients/components mentioned in the post + the dish image (if attached) + your culinary expertise to build a complete, accurate, practical recipe for that exact dish (divided into logical "group" sub-headers when the dish has multiple parts like main + sauce), and mention in "description" that the full recipe was completed by SousChef AI based on the dish description.
7. NON-RECIPE CLASSIFICATION GATE (STRICT — NEVER HALLUCINATE RECIPES FROM NON-FOOD CONTENT):
   - First determine whether the input is an edible food/drink recipe.
   - If the input is NOT a food/drink recipe — including fitness/stretches/mobility/qi-gong/workouts (e.g. neck rolls, hip circles, knee lifts, breathing, exercise mat, sneakers), skincare/cosmetics/hair care (eye cream, serum, wrinkles, scalp, hair mask/oil including DIY avocado pit for hair), gardening/plants, e-commerce product pages, plain shopping lists without preparation steps, motivation/mindset/general articles, or empty/login-walled pages — return ONLY:
     {"isRecipe": false, "nonRecipeReason": "הסבר קצר בעברית למה זה לא מתכון"}
   - If the input is borderline or minimal food/drink text where you are unsure whether it is a real recipe (e.g. a very brief infusion or vague food note), set "isRecipe": "unsure" and "uncertainReason": "הסבר קצר בעברית", and still include your best structured recipe fields.
   - If the input IS a genuine food/drink recipe (including real dish videos or "מתכון בתגובות" food posts), set "isRecipe": true.${feedbackSection}

JSON format to return:
{
  "isRecipe": true,
  "title": "שם המתכון בעברית",
  "description": "תיאור קצר בעברית",
  "difficulty": "קל",
  "timeEstimated": false,
  "servings": 4,
  "prepTimeMinutes": 10,
  "cookTimeMinutes": 15,
  "ingredients": [
    { "id": "ing_1", "name": "חלמונים גדולים", "amount": 4, "unit": "יחידות", "category": "dairy", "group": null, "originalText": "4 large egg yolks" },
    { "id": "ing_2", "name": "מלח גס", "amount": null, "unit": "לפי הטעם", "category": "spices", "group": "לרוטב", "originalText": "מלח גס לפי הטעם" }
  ],
  "instructions": [
    { "stepNumber": 1, "instruction": "הוראות השלב בעברית", "durationMinutes": 5, "tip": "טיפ אם יש" }
  ],
  "tags": ["אסייתי", "מהיר"]
}

Source text to parse:
${text}`;

    const parts: any[] = [{ text: prompt }];

    // Attach uploaded screenshot/photo directly if provided (P9)
    if (raw.inlineImageBase64) {
      parts.push({
        inlineData: {
          mimeType: raw.inlineImageMimeType || 'image/jpeg',
          data: raw.inlineImageBase64
        }
      });
    } else {
      // If the caption mentions "בתגובות" or is brief and we have a thumbnail URL, attach the image for multimodal context
      const needsVisualContext = /בתגובות|בתיאור|בפוסט|comments/i.test(text) || text.trim().length < 380;
      if (needsVisualContext && raw.thumbnailUrl && raw.thumbnailUrl.startsWith('http')) {
        try {
          const imgRes = await fetch(raw.thumbnailUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              'Referer': 'https://www.instagram.com/'
            },
            signal: AbortSignal.timeout(4500)
          });
          if (imgRes.ok) {
            const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
            if (contentType.startsWith('image/')) {
              const buf = await imgRes.arrayBuffer();
              parts.push({
                inlineData: {
                  mimeType: contentType.split(';')[0].trim(),
                  data: Buffer.from(buf).toString('base64')
                }
              });
            }
          }
        } catch (imgErr: any) {
          console.warn(`[LLM_PARSER] Optional thumbnail fetch skipped: ${imgErr.message}`);
        }
      }
    }

    const modelsToTry = await resolveGeminiModelsToTry(apiKey);
    let lastError: Error | null = null;

    for (let modelIdx = 0; modelIdx < modelsToTry.length; modelIdx++) {
      const model = modelsToTry[modelIdx];
      const elapsedBeforeModelMs = Date.now() - attemptStartedAt;
      const remainingBudgetMs = attemptBudgetMs - elapsedBeforeModelMs;
      if (modelIdx > 0 && remainingBudgetMs < 5000) {
        console.warn(
          `[LLM_PARSER] Stopping model failover to preserve attempt budget | attempt=${attemptNum} elapsedMs=${elapsedBeforeModelMs} budgetMs=${attemptBudgetMs}`
        );
        break;
      }

      const modelTimeoutMs = Math.max(
        5000,
        Math.min(modelIdx === 0 ? perModelTimeoutMs : Math.min(16000, perModelTimeoutMs), remainingBudgetMs)
      );
      const modelStartedAt = Date.now();

      try {
        console.log(`[LLM_PARSER] Calling Gemini model: ${model} (attempt=${attemptNum}, timeoutMs=${modelTimeoutMs})...`);
        const generationConfig: Record<string, any> = { responseMimeType: 'application/json' };
        // Disable hidden thinking tokens on thinking-capable Flash models for fast structured JSON extraction
        if (shouldDisableThinkingForModel(model)) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig
          }),
          signal: AbortSignal.timeout(modelTimeoutMs)
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(`Gemini ${model} HTTP ${res.status}: ${errText}`);
        }

        const data = (await res.json()) as any;
        const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!rawJson) {
          throw new Error(`Gemini ${model} returned empty response`);
        }

        const cleanedJson = rawJson.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
        const parsed = this.safeJsonParse(cleanedJson);

        if (parsed?.isRecipe === false) {
          const reasonText = typeof parsed.nonRecipeReason === 'string' ? parsed.nonRecipeReason.trim() : '';
          const reasonCode = inferReasonCodeFromText(`${reasonText}\n${text}`, raw.sourceUrl || '');
          throw new NonRecipeContentError(
            reasonCode,
            reasonText || mapNonRecipeReasonToHebrew(reasonCode),
            NOT_A_RECIPE_PRIMARY_MESSAGE
          );
        }

        if (parsed?.error) {
          const errStr = String(parsed.error);
          if (/לא נמצאו מצרכים|לא נמצא מתכון|not a recipe/i.test(errStr)) {
            const reasonCode = inferReasonCodeFromText(`${errStr}\n${text}`, raw.sourceUrl || '');
            throw new NonRecipeContentError(reasonCode, errStr, NOT_A_RECIPE_PRIMARY_MESSAGE);
          }
          throw new Error(errStr);
        }

        const canonical = this.buildCanonicalRecipe(parsed, raw);
        if (parsed?.isRecipe === 'unsure') {
          (canonical as any).__llmVerdict = 'unsure';
          (canonical as any).__llmReason = typeof parsed.uncertainReason === 'string' ? parsed.uncertainReason.trim() : '';
        }
        return canonical;
      } catch (err: any) {
        const modelElapsedMs = Date.now() - modelStartedAt;
        const cause = this.classifyLlmFailureCause(err);
        console.warn(
          `[LLM_PARSER] Model ${model} attempt failed | attempt=${attemptNum} elapsedMs=${modelElapsedMs} totalAttemptMs=${Date.now() - attemptStartedAt} errName=${err?.name || 'Error'} cause=${cause} message=${err?.message || String(err)}`
        );
        lastError = err;
        // Gracefully failover on timeouts, 5xx, 404, 429, network errors, or empty/truncated JSON
        if (this.isTransientLlmError(err) || (err?.message && err.message.includes('404'))) {
          continue;
        }
        throw err;
      }
    }

    throw lastError || new Error('כל ניסיונות הפנייה למודל Gemini נכשלו.');
  }

  private async callOpenAiApi(apiKey: string, raw: RawMediaContent, text: string): Promise<StructuredRecipe> {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You are an expert chef assistant. Parse social media video cooking text into structured JSON. Translate and output all recipe titles, descriptions, ingredient names, categories, group (Hebrew sub-header like "לרוטב", "לקרסט", "לבצק" if divided into sections, or null), and instructions in clear, accurate Hebrew. If the post describes a food dish and states "מתכון בתגובות" (recipe in comments), reconstruct the complete recipe for that dish based on the mentioned components.'
          },
          { role: 'user', content: text }
        ]
      }),
      signal: AbortSignal.timeout(25000)
    });

    if (!res.ok) {
      throw new Error(`OpenAI HTTP ${res.status}: ${await res.text()}`);
    }

    const data = (await res.json()) as any;
    const rawContent = data.choices?.[0]?.message?.content || '{}';
    const cleanedJson = rawContent.replace(/^```(?:json)?s*/i, '').replace(/```s*$/, '').trim();
    const parsed = this.safeJsonParse(cleanedJson);
    return this.buildCanonicalRecipe(parsed, raw);
  }

  private safeJsonParse(jsonString: string): any {
    try {
      return JSON.parse(jsonString);
    } catch (initialErr) {
      // Fix invalid backslash escapes (e.g. \ followed by non-JSON escape chars)
      const sanitized = jsonString.replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
      try {
        return JSON.parse(sanitized);
      } catch {
        throw initialErr;
      }
    }
  }

  private cleanGroupHeader(val?: unknown): string | null {
    if (typeof val !== 'string') return null;
    const cleaned = val
      .replace(/^[\s•\-*📌🔹🔸]+/, '')
      .replace(/[:：]+\s*$/, '')
      .trim();
    return cleaned.length > 0 ? cleaned : null;
  }

  private isSectionHeaderLine(name: string, amount: any, unit: any): boolean {
    if (typeof amount === 'number' || (unit && String(unit).trim().length > 0)) {
      return false;
    }
    const trimmed = name.trim();
    if (!trimmed || /\d/.test(trimmed)) return false;
    if (/[:：]\s*$/.test(trimmed) && trimmed.length <= 32) {
      return true;
    }
    return /^[\s•\-*]*(לרוטב|לקרסט|לבצק|למילוי|לציפוי|לקראמבל|למרינדה|לתיבול|להגשה|לקבב|לסלט|למרק|לשכבה|לגנאש|לקרם|לסירופ|לדגים|לירקות|לבשר|לעוף|לפסטה|לתחתית|לטופינג)(?:\s+[^\d:]{1,20})?[:：]?\s*$/.test(trimmed);
  }

  private static readonly HEBREW_LEADING_ADJECTIVES = new Set([
    'גדול', 'גדולה', 'גדולים', 'גדולות',
    'קטן', 'קטנה', 'קטנים', 'קטנות',
    'בינוני', 'בינונית', 'בינוניים', 'בינוניות',
    'טרי', 'טרייה', 'טריים', 'טריות',
    'קצוץ', 'קצוצה', 'קצוצים', 'קצוצות',
    'כתוש', 'כתושה', 'כתושים', 'כתושות',
    'מגורר', 'מגוררת', 'מגוררים', 'מגורד', 'מגורדת',
    'מומס', 'מומסת', 'מומסים',
    'רך', 'רכה', 'רכים',
    'גרוס', 'גרוסה', 'טחון', 'טחונה',
    'שחור', 'שחורה', 'לבן', 'חום', 'חומה', 'אדום', 'אדומה', 'ירוק', 'ירוקה', 'צהוב', 'צהובה',
    'גס', 'דק', 'חם', 'חמה', 'קר', 'קרה', 'פושר', 'פושרים',
    'יבש', 'יבשה', 'יבשים', 'מנופה', 'בשל', 'בשלה', 'שלם', 'שלמה', 'שלמים',
    'מתוק', 'מתוקה', 'מלוח', 'מלוחה', 'חריף', 'חריפה', 'מעושן', 'מעושנת', 'קלוי', 'קלויה', 'פרוס', 'פרוסה', 'פרוסים'
  ]);

  private static readonly RECOGNIZED_MEASUREMENT_UNITS = new Set([
    'גרם', 'ג׳', 'ג"', 'ק"ג', 'קילו', 'קילוגרם', 'מ"ל', 'מל', 'ליטר', 'ל׳',
    'כף', 'כפות', 'כפית', 'כפיות', 'כוס', 'כוסות', 'ספל',
    'יחידה', 'יחידות', 'יח׳', 'יח', 'שן', 'שיניים', 'שיני',
    'פרוסה', 'פרוסות', 'חתיכה', 'חתיכות', 'קובייה', 'קוביות',
    'חבילה', 'חבילות', 'אריזה', 'קופסה', 'קופסאות', 'שקית', 'שקיות',
    'צנצנת', 'בקבוק', 'פחית', 'פחיות', 'גביע', 'גביעים', 'מיכל', 'מיכלים',
    'צרור', 'צרורות', 'ענף', 'ענפים', 'עלה', 'עלים', 'גבעול', 'גבעולים',
    'קמצוץ', 'קורט', 'טיפה', 'טיפות', 'שפריץ', 'חופן', 'ראש', 'ראשים',
    'לפי הטעם', 'g', 'gr', 'gram', 'grams', 'kg', 'ml', 'l', 'liter',
    'tbsp', 'tsp', 'cup', 'cups', 'oz', 'lb', 'lbs', 'unit', 'units', 'piece', 'pieces', 'clove', 'cloves', 'slice', 'slices', 'pinch'
  ]);

  public static stripHebrewNiqqud(text: string): string {
    return (text || '').replace(/[\u0591-\u05C7]/g, '').trim();
  }

  public static normalizeForQuantityMatch(name: string): string {
    return LlmParserService.stripHebrewNiqqud(name)
      .toLowerCase()
      .replace(/[׳'"]/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  private static isSingleToTasteToken(token: string): boolean {
    const clean = LlmParserService.normalizeForQuantityMatch(token);
    if (!clean) return false;
    return /^(?:מלח(?:\s*(?:גס|ים|אטלנטי|דק|ולבן|ורוד))?|פלפל(?!\s*(?:אדום|ירוק|צהוב|כתום|חריף|מתוק|פעמון|ממולא))(?:\s*(?:שחור|לבן|גרוס|אנגלי|טחון|גרוס טרי|שחור גרוס))?|מים|שמן\s*לטיגון(?:\s*עמוק)?|שמן\s*זית\s*לזילוף|שמן\s*זית\s*לטיגון|חמאה\s*לטיגון|תרסיס\s*שמן|רוטב|סילאן|דבש|סויה|רוטב\s*סויה|חומץ(?:\s*(?:בלסמי|תפוחים|יין))?|לימון\s*סחוט|מיץ\s*לימון|פפריקה(?:\s*(?:מתוקה|מעושנת|חריפה|בשמן))?|כמון(?:\s*טחון)?|כורכום|אורגנו|בזיליקום(?:\s*טרי)?|פטרוזיליה(?:\s*קצוצה)?|כוסברה(?:\s*קצוצה)?|תימין|טימין|רוזמרין|שמיר|צ\'ילי(?:\s*גרוס)?|צילי|סומק|סומאק|זעתר|קינמון|אגוז\s*מוסקט|קארי|צנוברים|שומשום|בצל\s*ירוק|עירית|קליפת\s*לימון|גרידת\s*לימון|בהרט|חוויאג|הל|ציפורן|תיבול|תבלינים|salt|black pepper|pepper|seasoning|herbs|frying oil|cooking spray)/i.test(clean);
  }

  public static isToTasteIngredient(name: string, group?: string | null): boolean {
    if (group && /(הגשה|תיבול)/i.test(group)) return true;
    const cleaned = LlmParserService.normalizeForQuantityMatch(name)
      .replace(/\s*לפי הטעם\s*/g, ' ')
      .trim();
    if (!cleaned) return false;
    const parts = cleaned
      .split(/(?:\s*[,&+/]\s*|\s+ו-?\s*|\s+או\s+|\s+ו(?=[\u0590-\u05FF]))/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length === 0) return false;
    if (parts.every((p) => LlmParserService.isSingleToTasteToken(p))) return true;
    return LlmParserService.isSingleToTasteToken(cleaned);
  }

  private static readonly DEFAULT_INGREDIENT_QUANTITIES: Array<{
    pattern: RegExp;
    perServing?: number;
    perFourServings?: number;
    unit: string;
    unitPlural?: string;
  }> = [
      // Hard cheeses ordered BEFORE generic dairy/pasta
      { pattern: /(פקורינו|פרמזן|גרנה\s*פדנו|גבינה\s*קשה|קשקבל|pecorino|parmesan|hard\s*cheese)/i, perServing: 20, unit: 'גרם' },
      // Pasta & noodles
      { pattern: /(ספגטי|לינגוויני|פטוצ׳יני|פטוציני|פטוצ'יני|ריגטוני|פפרדלה|טליאטלה|פנה|פוזילי|מקרוני|פסטה|אטריות|spaghetti|pasta|penne|fettuccine|linguine)/i, perServing: 100, unit: 'גרם' },
      // Rice & grains
      { pattern: /(אורז|קוסקוס|בורגול|קינואה|עדשים|גריסים|rice|couscous|quinoa)/i, perServing: 75, unit: 'גרם' },
      // Flour
      { pattern: /(?:^|\s)(קמח|flour)(?:\s|$)/i, perServing: 40, unit: 'גרם' },
      // Sugar
      { pattern: /(סוכר|sugar)/i, perServing: 15, unit: 'גרם' },
      // Butter (non-frying)
      { pattern: /(חמאה|butter)/i, perServing: 15, unit: 'גרם' },
      // Oil (non-frying): 1 tbsp per 4 servings
      { pattern: /(שמן\s*זית|שמן\s*קנולה|שמן\s*חמניות|שמן\s*שומשום|שמן\s*צמחי|שמן\s*קוקוס|שמן\s*אבוקדו|(?:^|\s)שמן(?:\s|$)|olive\s*oil|\boil\b)/i, perFourServings: 1, unit: 'כף', unitPlural: 'כפות' },
      // Potatoes / bread fallbacks
      { pattern: /(תפוחי אדמה|תפו"א|תפוח אדמה|בטטה|בטטות)/i, perServing: 150, unit: 'גרם' },
      { pattern: /(לחם|פיתה|פיתות|לחמניה|לחמניות|טורטייה|טורטיות)/i, perServing: 1, unit: 'יחידות' }
    ];

  public normalizeIngredientFields(
    rawName: string,
    rawAmount: unknown,
    rawUnit: unknown,
    servings = 4,
    group?: string | null,
    existingMeta?: {
      amountEstimated?: boolean;
      qtySource?: 'explicit' | 'default' | 'missing';
      qtyMode?: 'exact' | 'to_taste' | 'missing';
      quantityMissing?: boolean;
      missingQty?: boolean;
    }
  ): {
    name: string;
    amount: number | null;
    unit: string | null;
    quantityMissing?: boolean;
    missingQty?: boolean;
    amountEstimated?: boolean;
    qtySource?: 'explicit' | 'default' | 'missing';
    qtyMode?: 'exact' | 'to_taste' | 'missing';
  } {
    const beforeSnapshot = { name: rawName, amount: rawAmount, unit: rawUnit };
    let name = this.normalizeHebrewIngredientOrder(rawName) || 'מצרך';
    const hasEmbeddedToTaste = /לפי הטעם/i.test(name);
    if (hasEmbeddedToTaste) {
      name = name.replace(/\s*לפי הטעם\s*/gi, ' ').replace(/\s+/g, ' ').trim() || name;
    }

    let amount: number | null = null;
    if (typeof rawAmount === 'number') {
      amount = Number.isFinite(rawAmount) && rawAmount > 0 ? rawAmount : null;
    } else if (typeof rawAmount === 'string') {
      const cleanAmt = rawAmount.trim();
      if (cleanAmt && !/^(null|n\/a|na|none|לפי הטעם|-|0+(?:\.0+)?)$/i.test(cleanAmt)) {
        const parsedNum = Number(cleanAmt);
        amount = Number.isFinite(parsedNum) && parsedNum > 0 ? parsedNum : null;
      }
    }

    let unit = typeof rawUnit === 'string' && rawUnit.trim().length > 0 ? rawUnit.trim() : null;
    if (unit && /^(null|n\/a|na|none|-|0)$/i.test(unit)) {
      unit = null;
    }
    let quantityMissing: boolean | undefined;
    let amountEstimated: boolean | undefined = amount !== null ? existingMeta?.amountEstimated : undefined;
    let qtySource: 'explicit' | 'default' | 'missing' = amount !== null ? (existingMeta?.qtySource || 'explicit') : 'missing';
    let qtyMode: 'exact' | 'to_taste' | 'missing' = amount !== null ? (existingMeta?.qtyMode || 'exact') : 'missing';

    // Issue 1: If LLM placed a Hebrew adjective/modifier in `unit` instead of a real measurement unit, move it onto `name`
    if (unit && !LlmParserService.RECOGNIZED_MEASUREMENT_UNITS.has(unit.toLowerCase())) {
      const unitWords = unit.split(/\s+/);
      const isAdjectiveUnit = unitWords.every((w) => LlmParserService.HEBREW_LEADING_ADJECTIVES.has(w));
      if (isAdjectiveUnit) {
        if (!name.includes(unit)) {
          name = `${name} ${unit}`.trim();
        }
        unit = null;
      }
    }

    // P1: Whenever quantity is missing (null, 0, "", "N/A", "לפי הטעם"), classify to-taste vs default-table vs missing
    if (amount === null) {
      const normalizedMatch = LlmParserService.normalizeForQuantityMatch(name);
      if (LlmParserService.isToTasteIngredient(name, group) || (hasEmbeddedToTaste && !LlmParserService.DEFAULT_INGREDIENT_QUANTITIES.some((e) => e.pattern.test(normalizedMatch)))) {
        unit = 'לפי הטעם';
        qtySource = 'explicit';
        qtyMode = 'to_taste';
      } else if (/(ביצ|ביצה|ביצים|חלמון|חלמונים|חלבון|חלבונים|\begg\b|\beggs\b|\byolk\b|\byolks\b)/i.test(normalizedMatch)) {
        // Explicit rule: eggs / yolks have NO default and remain explicitly flagged missing
        unit = null;
        quantityMissing = true;
        qtySource = 'missing';
        qtyMode = 'missing';
      } else {
        const defaultEntry = LlmParserService.DEFAULT_INGREDIENT_QUANTITIES.find((entry) => entry.pattern.test(normalizedMatch));
        if (defaultEntry) {
          const safeServings = Math.max(1, servings || 4);
          if (typeof defaultEntry.perFourServings === 'number') {
            const count = Math.max(1, Math.round((safeServings / 4) * defaultEntry.perFourServings));
            amount = count;
            unit = count === 1 ? defaultEntry.unit : (defaultEntry.unitPlural || defaultEntry.unit);
          } else {
            amount = safeServings * (defaultEntry.perServing || 1);
            unit = defaultEntry.unit;
          }
          amountEstimated = true;
          qtySource = 'default';
          qtyMode = 'exact';
        } else {
          unit = null;
          quantityMissing = true;
          qtySource = 'missing';
          qtyMode = 'missing';
        }
      }
    }

    const result = {
      name,
      amount,
      unit,
      qtySource,
      qtyMode,
      ...(quantityMissing ? { quantityMissing: true, missingQty: true } : {}),
      ...(amountEstimated ? { amountEstimated: true } : {})
    };

    if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test') {
      console.debug('[POST_PROCESS_ING]', { before: beforeSnapshot, after: result });
    }
    return result;
  }

  /**
   * Post-processes any extracted or cached recipe so ingredient quantities/markers and thumbnails
   * always satisfy P1 and P3 invariants before delivery to clients.
   */
  public postProcessRecipe(recipe: StructuredRecipe): StructuredRecipe {
    const servingsCount = typeof recipe.servings === 'number' && recipe.servings > 0 ? recipe.servings : 4;
    const ingredients: Ingredient[] = (recipe.ingredients || []).map((ing, idx) => {
      const normalized = this.normalizeIngredientFields(ing.name, ing.amount, ing.unit, servingsCount, ing.group, ing);
      return {
        id: ing.id || `ing_${idx + 1}`,
        name: normalized.name,
        amount: normalized.amount,
        unit: normalized.unit,
        category: ing.category || 'other',
        group: ing.group ?? null,
        qtySource: normalized.qtySource,
        qtyMode: normalized.qtyMode,
        ...(normalized.quantityMissing ? { quantityMissing: true, missingQty: true } : {}),
        ...(normalized.amountEstimated ? { amountEstimated: true } : {}),
        originalText: ing.originalText || normalized.name
      };
    });

    const shoppingMap = new Map<string, string[]>();
    for (const ing of ingredients) {
      const cat = ing.category;
      const current = shoppingMap.get(cat) || [];
      const qtyStr = ing.amount !== null
        ? `${ing.amountEstimated ? '~' : ''}${ing.amount}${ing.unit ? ` ${ing.unit}` : ''}`
        : (ing.qtyMode === 'to_taste' || ing.unit === 'לפי הטעם'
          ? 'לפי הטעם'
          : (ing.quantityMissing || ing.missingQty ? 'כמות חסרה' : ''));
      const itemLabel = qtyStr ? `${ing.name} (${qtyStr})` : ing.name;
      current.push(itemLabel);
      shoppingMap.set(cat, current);
    }
    const shoppingList: ShoppingCategoryItem[] = Array.from(shoppingMap.entries()).map(
      ([category, items]) => ({ category, items })
    );

    let sanitizedImageUrl = isStockPhotoUrl(recipe.imageUrl) ? '' : recipe.imageUrl;
    if (ExtractorService.isYouTubeAutoFrameUrl(sanitizedImageUrl)) {
      const vid = ExtractorService.extractYouTubeVideoId(sanitizedImageUrl) || ExtractorService.extractYouTubeVideoId(recipe.sourceUrl);
      if (vid) {
        sanitizedImageUrl = `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
      }
    }
    const sanitizedCandidates = Array.isArray(recipe.candidateImages)
      ? recipe.candidateImages.filter((u) => !ExtractorService.isYouTubeAutoFrameUrl(u))
      : undefined;

    const { candidateImages: _origCandidateImages, ...restRecipe } = recipe;
    return {
      ...restRecipe,
      imageUrl: sanitizedImageUrl,
      ...(sanitizedCandidates && sanitizedCandidates.length > 0 ? { candidateImages: sanitizedCandidates } : {}),
      ingredients,
      shoppingList
    };
  }

  /**
   * Fixes literal English->Hebrew adjective-before-noun inversions such as
   * "גדולים חלמונים" -> "חלמונים גדולים" or "שחור פלפל" -> "פלפל שחור".
   */
  /**
   * Re-runs ingredient & thumbnail post-processing on cached recipes (including async YouTube
   * thumbnail upgrade when cache holds an auto-generated hq1/hq2/hq3 storyboard frame).
   */
  public async postProcessCachedRecipes(recipes: StructuredRecipe[]): Promise<StructuredRecipe[]> {
    const processed: StructuredRecipe[] = [];
    for (const rawRecipe of recipes) {
      const hadAutoFrame = ExtractorService.isYouTubeAutoFrameUrl(rawRecipe?.imageUrl);
      const next = this.postProcessRecipe(rawRecipe);
      if (hadAutoFrame) {
        const vid = ExtractorService.extractYouTubeVideoId(rawRecipe?.imageUrl)
          || ExtractorService.extractYouTubeVideoId(next.sourceUrl);
        if (vid) {
          try {
            const resolved = await ExtractorService.resolveOfficialYouTubeThumbnail(vid);
            next.imageUrl = resolved.primary;
            next.candidateImages = resolved.candidates;
          } catch {
            // Keep synchronous hqdefault.jpg fallback from postProcessRecipe
          }
        }
      }
      processed.push(next);
    }
    return processed;
  }

  public normalizeHebrewIngredientOrder(name: string): string {
    const trimmed = (name || '').trim();
    if (!trimmed) return trimmed;
    const words = trimmed.split(/\s+/);
    if (words.length >= 2 && LlmParserService.HEBREW_LEADING_ADJECTIVES.has(words[0])) {
      // Move leading adjective(s) after the noun(s), preserving any trailing modifiers
      const adjectives: string[] = [];
      let idx = 0;
      while (idx < words.length - 1 && LlmParserService.HEBREW_LEADING_ADJECTIVES.has(words[idx])) {
        adjectives.push(words[idx]);
        idx++;
      }
      if (adjectives.length > 0 && idx < words.length) {
        const noun = words[idx];
        const rest = words.slice(idx + 1);
        return [noun, ...adjectives, ...rest].join(' ');
      }
    }
    return trimmed;
  }

  /**
   * Calibrates recipe difficulty deterministically using step count, total time, and culinary techniques.
   */
  public calibrateDifficulty(
    instructions: InstructionStep[],
    totalMinutes: number | null,
    llmDifficulty?: unknown
  ): 'קל' | 'בינוני' | 'מתקדם' {
    const stepCount = instructions.length;
    const allText = instructions.map((s) => s.instruction || '').join(' ');
    const hasAdvancedTechnique = /(בצק עלים|שמרים|התפחה|מרנג|קראמל|סו-ויד|סו ויד|טמפרינג|ציר עצמות|זיגוג|קונפי|פילה דג)/i.test(allText);
    const hasMediumTechnique = /(הקצפה|טיגון עמוק|צלייה ממושכת|ריזוטו|בשאמל|אמולסיה|לישה)/i.test(allText);

    if (hasAdvancedTechnique || stepCount >= 10 || (totalMinutes !== null && totalMinutes > 90)) {
      return 'מתקדם';
    }
    if (stepCount <= 5 && !hasMediumTechnique && (totalMinutes === null || totalMinutes <= 45)) {
      return 'קל';
    }
    if (llmDifficulty === 'קל' || llmDifficulty === 'בינוני' || llmDifficulty === 'מתקדם') {
      if (llmDifficulty === 'בינוני' && stepCount <= 5 && (totalMinutes === null || totalMinutes <= 35) && !hasMediumTechnique) {
        return 'קל';
      }
      return llmDifficulty;
    }
    return stepCount <= 6 && (totalMinutes === null || totalMinutes <= 45) ? 'קל' : 'בינוני';
  }

  /**
   * P1 Validation pass: detects Hebrew word-order inversions, unquantified core ingredients, or missing steps.
   */
  public validateRecipeQuality(recipe: StructuredRecipe, _raw: RawMediaContent): string[] {
    const errors: string[] = [];
    if (!recipe.ingredients || recipe.ingredients.length === 0) {
      errors.push('לא חולצו מצרכים כלל.');
      return errors;
    }
    if (!recipe.instructions || recipe.instructions.length === 0) {
      errors.push('לא חולצו שלבי הכנה כלל.');
    }

    let unquantifiedCount = 0;
    for (const ing of recipe.ingredients) {
      const firstWord = (ing.name || '').trim().split(/\s+/)[0];
      if (firstWord && LlmParserService.HEBREW_LEADING_ADJECTIVES.has(firstWord)) {
        errors.push(`סדר מילים הפוך במצרך "${ing.name}" — יש לכתוב שם עצם לפני שם תואר (לדוגמה: "חלמונים גדולים" ולא "גדולים חלמונים").`);
      }

      const isGarnishOrCondiment =
        ing.group === 'להגשה' ||
        /^(מלח|פלפל|מים|שמן|חמאה|רוטב|סילאן|דבש|סויה|חומץ|לימון|פפריקה|כמון|כורכום|אורגנו|בזיליקום|פטרוזיליה|כוסברה|תימין|רוזמרין|צ\'ילי|צילי|סומק|זעתר|קינמון|צנוברים|שומשום|בצל ירוק|קליפת לימון)/i.test(ing.name || '');
      if (ing.amount === null && !isGarnishOrCondiment && ing.unit !== 'לפי הטעם') {
        unquantifiedCount++;
      }
    }

    if (recipe.ingredients.length >= 2 && unquantifiedCount / recipe.ingredients.length > 0.5) {
      errors.push('רוב המצרכים חסרים כמויות או יחידות מידה — אנא השלם כמויות מדויקות מהמקור או סמן "לפי הטעם" רק לתיבול/הגשה.');
    }

    return errors;
  }

  private buildCanonicalRecipe(parsed: any, raw: RawMediaContent): StructuredRecipe {
    const rawIngredients: any[] = Array.isArray(parsed.ingredients) ? parsed.ingredients : [];
    const ingredients: Ingredient[] = [];
    let headerLineGroup: string | null = null;

    for (let i = 0; i < rawIngredients.length; i++) {
      const ing = rawIngredients[i];
      if (!ing) continue;
      const rawName = typeof ing.name === 'string' ? ing.name.trim() : '';
      if (this.isSectionHeaderLine(rawName, ing.amount, ing.unit)) {
        headerLineGroup = this.cleanGroupHeader(rawName);
        continue;
      }
      const explicitGroup = this.cleanGroupHeader(ing.group);
      const effectiveGroup = explicitGroup ?? headerLineGroup ?? null;
      const servingsCount = typeof parsed.servings === 'number' && parsed.servings > 0 ? parsed.servings : 4;
      const normalizedIng = this.normalizeIngredientFields(rawName, ing.amount, ing.unit, servingsCount, effectiveGroup);

      ingredients.push({
        id: ing.id || `ing_${ingredients.length + 1}`,
        name: normalizedIng.name,
        amount: normalizedIng.amount,
        unit: normalizedIng.unit,
        category: ['produce', 'dairy', 'meat', 'pantry', 'spices', 'bakery'].includes(ing.category) ? ing.category : 'other',
        group: effectiveGroup,
        qtySource: normalizedIng.qtySource,
        qtyMode: normalizedIng.qtyMode,
        ...(normalizedIng.quantityMissing ? { quantityMissing: true, missingQty: true } : {}),
        ...(normalizedIng.amountEstimated ? { amountEstimated: true } : {}),
        originalText: ing.originalText || normalizedIng.name
      });
    }

    const instructions: InstructionStep[] = (parsed.instructions || []).map((st: any, i: number) => ({
      stepNumber: st.stepNumber || i + 1,
      instruction: st.instruction || '',
      durationMinutes: typeof st.durationMinutes === 'number' && Number.isFinite(st.durationMinutes) && st.durationMinutes > 0
        ? st.durationMinutes
        : undefined,
      tip: (st.tip && typeof st.tip === 'string') ? st.tip : undefined
    }));

    // Build categorized shopping list
    const shoppingMap = new Map<string, string[]>();
    for (const ing of ingredients) {
      const cat = ing.category;
      const current = shoppingMap.get(cat) || [];
      const qtyStr = ing.amount !== null
        ? `${ing.amount}${ing.unit ? ` ${ing.unit}` : ''}`
        : (ing.unit || (ing.quantityMissing ? 'כמות חסרה' : ''));
      const itemLabel = qtyStr ? `${ing.name} (${qtyStr})` : ing.name;
      current.push(itemLabel);
      shoppingMap.set(cat, current);
    }

    const shoppingList: ShoppingCategoryItem[] = Array.from(shoppingMap.entries()).map(
      ([category, items]) => ({ category, items })
    );

    const prep = typeof parsed.prepTimeMinutes === 'number' ? parsed.prepTimeMinutes : null;
    const cook = typeof parsed.cookTimeMinutes === 'number' ? parsed.cookTimeMinutes : null;
    const total = (prep !== null && cook !== null) ? prep + cook : (prep ?? cook ?? null);
    const timeEstimated = typeof parsed.timeEstimated === 'boolean' ? parsed.timeEstimated : (prep === null && cook === null);
    const difficulty = this.calibrateDifficulty(instructions, total, parsed.difficulty);

    // 1. Priority 1: Real cover image extracted from link/video or uploaded screenshot.
    // Never assign stock Unsplash/Pexels/Pixabay food photos for extracted recipes.
    let imageUrl = '';
    if (raw.thumbnailUrl && raw.thumbnailUrl.startsWith('http') && !isStockPhotoUrl(raw.thumbnailUrl)) {
      imageUrl = raw.thumbnailUrl;
    } else if (raw.inlineImageBase64 && raw.inlineImageBase64.length <= 2 * 1024 * 1024) {
      imageUrl = `data:${raw.inlineImageMimeType || 'image/jpeg'};base64,${raw.inlineImageBase64}`;
    }

    return {
      id: `rec_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      title: parsed.title || 'מתכון ביתי משובח',
      description: parsed.description || 'מתכון שחולץ ועובד מסרטון רשת חברתית.',
      sourceUrl: raw.sourceUrl,
      platform: raw.platform,
      imageUrl,
      ...(raw.candidateImages && raw.candidateImages.length > 0 ? { candidateImages: raw.candidateImages } : {}),
      difficulty,
      timeEstimated,
      servings: typeof parsed.servings === 'number' ? parsed.servings : 4,
      prepTimeMinutes: prep,
      cookTimeMinutes: cook,
      totalTimeMinutes: total,
      ingredients,
      instructions,
      shoppingList,
      tags: Array.isArray(parsed.tags) ? parsed.tags : ['מתכון שחולץ'],
      createdAt: new Date().toISOString()
    };
  }

  private deterministicHebrewParse(raw: RawMediaContent, text: string): StructuredRecipe {
    const isCarbonara = text.toLowerCase().includes('carbonara') || text.toLowerCase().includes('guanciale');
    const isShakshuka = text.toLowerCase().includes('shakshuka');
    const isCabbageOrVeg = /כרוב|ירקות בתנור|ירקות צלוי|cabbage|cauliflower/i.test(text);

    let title = 'מתכון שף ביתי מיוחד';
    let description = 'מתכון שחולץ ועובד מסרטון רשת חברתית.';
    let prepTimeMinutes: number | null = 10;
    let cookTimeMinutes: number | null = 20;
    let servings: number | null = 4;
    const ingredients: Ingredient[] = [];
    const instructions: InstructionStep[] = [];
    const tags: string[] = ['קל ומהיר'];

    if (isCarbonara) {
      title = 'ספגטי קרבונרה איטלקי אותנטי';
      description = 'קרבונרה רומאית קלאסית עם גואנצ\'לה פריך, פקורינו רומאנו וקרם חלמונים משי.';
      prepTimeMinutes = 10;
      cookTimeMinutes = 15;
      tags.push('איטלקי', 'פסטה', 'ארוחת ערב');

      ingredients.push(
        { id: 'ing_1', name: 'ספגטי איכותי', amount: 400, unit: 'גרם', category: 'pantry', originalText: '400g spaghetti' },
        { id: 'ing_2', name: 'גואנצ\'לה או פנצ\'טה', amount: 150, unit: 'גרם', category: 'meat', originalText: '150g guanciale' },
        { id: 'ing_3', name: 'חלמוני ביצה טריים', amount: 4, unit: 'יחידות', category: 'dairy', originalText: '4 egg yolks' },
        { id: 'ing_4', name: 'גבינת פקורינו רומאנו', amount: 50, unit: 'גרם', category: 'dairy', originalText: '50g pecorino' },
        { id: 'ing_5', name: 'פלפל שחור גרוס טרי', amount: null, unit: null, category: 'spices', originalText: 'black pepper to taste' }
      );

      instructions.push(
        { stepNumber: 1, instruction: 'מרתיחים סיר גדול עם מים מומלחים ומבשלים את הספגטי עד לדרגת אל-דנטה.', durationMinutes: 9 },
        { stepNumber: 2, instruction: 'חותכים את הגואנצ\'לה לרצועות ומטגנים במחבת רחבה על אש בינונית עד לפריכות והזהבה.', durationMinutes: 6 },
        { stepNumber: 3, instruction: 'בקערה נפרדת, טורפים את החלמונים עם הפקורינו המגורר והרבה פלפל שחור גרוס.', tip: 'שומרים חצי כוס ממי בישול הפסטה' },
        { stepNumber: 4, instruction: 'מכבים את האש, מעבירים את הפסטה למחבת, מוזגים את קרם החלמונים ומעט ממי הפסטה ומערבבים במרץ לקבלת רוטב קרמי מושלם.' }
      );
    } else if (isShakshuka) {
      title = 'שקשוקה ים-תיכונית פיקנטית';
      description = 'ביצי משק רכות מבושלות ברוטב עגבניות, פלפלים ושום עשיר ומתובל.';
      prepTimeMinutes = 10;
      cookTimeMinutes = 20;
      tags.push('ארוחת בוקר', 'ים תיכוני', 'צמחוני');

      ingredients.push(
        { id: 'ing_1', name: 'ביצים טריות', amount: 4, unit: 'יחידות', category: 'dairy', originalText: '4 eggs' },
        { id: 'ing_2', name: 'עגבניות מרוסקות', amount: 1, unit: 'פחית', category: 'pantry', originalText: '1 can crushed tomatoes' },
        { id: 'ing_3', name: 'פלפל אדום מתוק', amount: 1, unit: 'יחידה', category: 'produce', originalText: '1 bell pepper' },
        { id: 'ing_4', name: 'שיני שום כתושות', amount: 3, unit: 'שיניים', category: 'produce', originalText: '3 garlic cloves' },
        { id: 'ing_5', name: 'כמון טחון', amount: 1, unit: 'כפית', category: 'spices', originalText: '1 tsp cumin' },
        { id: 'ing_6', name: 'פפריקה מתוקה בשמן', amount: 1, unit: 'כף', category: 'spices', originalText: '1 tbsp paprika' },
        { id: 'ing_7', name: 'פטרוזיליה קצוצה', amount: null, unit: null, category: 'produce', originalText: 'fresh parsley' }
      );

      instructions.push(
        { stepNumber: 1, instruction: 'מטגנים את הפלפל והשום בשמן זית עד לריכוך והזהבה קלה.', durationMinutes: 5 },
        { stepNumber: 2, instruction: 'מוסיפים את העגבניות המרוסקות והתבלינים, ומבשלים על אש נמוכה עד להסמכה.', durationMinutes: 10 },
        { stepNumber: 3, instruction: 'יוצרים 4 גומחות ברוטב ושוברים לתוכן את הביצים. מכסים ומבשלים עד שהחלבון מתייצב.', durationMinutes: 5 },
        { stepNumber: 4, instruction: 'מפזרים פטרוזיליה קצוצה ומגישים לוהט לצד חלה טרייה.' }
      );
    } else if (isCabbageOrVeg) {
      title = 'כרוב צלוי בקרם מיסו ושומשום קלוי';
      description = 'רבעי כרוב צלויים בתנור עד להזהבה עמוקה בליווי קרם מיסו עדין ושומשום קלוי.';
      prepTimeMinutes = 10;
      cookTimeMinutes = 30;
      tags.push('צמחוני', 'תוספות', 'ירקות צלויים');

      ingredients.push(
        { id: 'ing_1', name: 'כרוב חתוך לרבעים', amount: 1, unit: 'יחידה', category: 'produce', originalText: '1 כרוב חתוך לרבעים' },
        { id: 'ing_2', name: 'מיסו לבן', amount: 2, unit: 'כפות', category: 'pantry', originalText: '2 כפות מיסו לבן' },
        { id: 'ing_3', name: 'קרם קוקוס או שמנת', amount: 100, unit: 'מ"ל', category: 'dairy', originalText: '100 מ"ל קרם קוקוס או שמנת' },
        { id: 'ing_4', name: 'שמן זית', amount: 2, unit: 'כפות', category: 'pantry', originalText: 'שמן זית' },
        { id: 'ing_5', name: 'שומשום קלוי', amount: null, unit: 'לפי הטעם', category: 'spices', originalText: 'שומשום קלוי' }
      );

      instructions.push(
        { stepNumber: 1, instruction: 'מורחים את הכרוב בשמן וצולים בתנור בחום של 200 מעלות כ-30 דקות עד להזהבה.', durationMinutes: 30 },
        { stepNumber: 2, instruction: 'מערבבים את המיסו עם הקרם ויוצקים מעל להגשה.' }
      );
    } else {
      title = 'מאפה ביתי מתוק ומהיר';
      description = 'מתכון פשוט, טעים ומנצח שחולץ ישירות מסרטון הרשת.';
      prepTimeMinutes = 15;
      cookTimeMinutes = 25;
      tags.push('אפייה', 'קינוחים');

      ingredients.push(
        { id: 'ing_1', name: 'קמח לבן מנופה', amount: 2, unit: 'כוסות', category: 'pantry', originalText: '2 cups flour' },
        { id: 'ing_2', name: 'חלב', amount: 1, unit: 'כוס', category: 'dairy', originalText: '1 cup milk' },
        { id: 'ing_3', name: 'ביצים', amount: 2, unit: 'יחידות', category: 'dairy', originalText: '2 eggs' },
        { id: 'ing_4', name: 'סוכר', amount: 1, unit: 'כף', category: 'pantry', originalText: '1 tbsp sugar' },
        { id: 'ing_5', name: 'מלח דק', amount: null, unit: null, category: 'spices', originalText: 'pinch of salt' }
      );

      instructions.push(
        { stepNumber: 1, instruction: 'מחממים תנור ל-180 מעלות ומשמנים תבנית אפייה.', durationMinutes: 5 },
        { stepNumber: 2, instruction: 'טורפים בקערה את המצרכים היבשים והרטובים עד לקבלת תערובת חלקה.', durationMinutes: 5 },
        { stepNumber: 3, instruction: 'יוצקים לתבנית ואופים עד להזהבה קיסם יוצא יבש.', durationMinutes: 25 }
      );
    }

    const totalTimeMinutes =
      (prepTimeMinutes !== null && cookTimeMinutes !== null)
        ? prepTimeMinutes + cookTimeMinutes
        : null;

    // Build categorized shopping list
    const shoppingMap = new Map<string, string[]>();
    for (const ing of ingredients) {
      const cat = ing.category;
      const current = shoppingMap.get(cat) || [];
      const itemLabel = ing.amount && ing.unit
        ? `${ing.name} (${ing.amount} ${ing.unit})`
        : ing.name;
      current.push(itemLabel);
      shoppingMap.set(cat, current);
    }

    const shoppingList: ShoppingCategoryItem[] = Array.from(shoppingMap.entries()).map(
      ([category, items]) => ({ category, items })
    );

    // Never assign stock food photos for text/no-image/deterministic extractions.
    let imageUrl = '';
    if (raw.thumbnailUrl && raw.thumbnailUrl.startsWith('http') && !isStockPhotoUrl(raw.thumbnailUrl)) {
      imageUrl = raw.thumbnailUrl;
    } else if (raw.inlineImageBase64) {
      imageUrl = `data:${raw.inlineImageMimeType || 'image/jpeg'};base64,${raw.inlineImageBase64}`;
    }

    return {
      id: `rec_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      title,
      description,
      sourceUrl: raw.sourceUrl,
      platform: raw.platform,
      imageUrl,
      servings,
      prepTimeMinutes,
      cookTimeMinutes,
      totalTimeMinutes,
      ingredients,
      instructions,
      shoppingList,
      tags,
      createdAt: new Date().toISOString()
    };
  }

  /**
   * Semantic culinary photo resolver:
   * Maps dish types (cake, pasta, burger/meat, salad, etc.) in Hebrew and English to high-resolution culinary photos.
   * If no confident match can be determined, returns undefined so neutral placeholder is rendered.
   */
  public resolveThematicFoodImage(title: string, tags: string[] = [], text: string = ''): string | undefined {
    const combined = `${title} ${tags.join(' ')} ${text}`.toLowerCase();

    // 1. Cakes, desserts, cookies, chocolate, sweet pastries (explicit sweet/dessert terms, never standalone 'קרם')
    if (/(?:עוג[הת]|עוגיות|קינוח|קינוחים|מוס|בראוניז?|טארט|פאי|פנקייק|קרפ|וופל|דונאטס?|שמרים\s*מתוק|סופלה|קרם\s*ברולה|עוגת\s*קרם|\b(?:cake|cakes|dessert|desserts|cookie|cookies|brownie|brownies|pie|tart|sweet|sweets)\b)/i.test(combined)) {
      if (/עוגי|cookie/i.test(combined)) {
        return 'https://images.unsplash.com/photo-1499636136210-6f4ee915583e?w=800&auto=format&fit=crop';
      }
      if (/פנקייק|pancake|קרפ|crepe/i.test(combined)) {
        return 'https://images.unsplash.com/photo-1567620905732-2d1ec7ab7445?w=800&auto=format&fit=crop';
      }
      return 'https://images.unsplash.com/photo-1578985545062-69928b1d9587?w=800&auto=format&fit=crop';
    }

    // 2. Roasted vegetables, Cabbage, Cauliflower (must precede general rules to prevent misclassification)
    if (/כרוב|צלוי|ירקות בתנור|ירקות צלוי|ירקות אפוי|כרובית|roasted veg|cabbage|cauliflower/i.test(combined)) {
      return 'https://images.unsplash.com/photo-1540420773420-3366772f4999?w=800&auto=format&fit=crop';
    }

    // 3. Meat, burgers, kebabs, steaks, chicken, shawarma, ribs
    if (/המבורגר|סמאש|קבב|בשר|אנטריקוט|סטייק|צלעות|שווארמה|עוף|פרגית|שניצל|כנפיים|נקניק|אסאדו|בורגר|meat|burger|kebab|steak|chicken|ribs|bbq|shawarma/i.test(combined)) {
      if (/המבורגר|סמאש|בורגר|burger/i.test(combined)) {
        return 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?w=800&auto=format&fit=crop';
      }
      if (/עוף|פרגית|שניצל|כנפיים|chicken/i.test(combined)) {
        return 'https://images.unsplash.com/photo-1598515214211-89d3c73ae83b?w=800&auto=format&fit=crop';
      }
      if (/קבב|באגט|kebab/i.test(combined)) {
        return 'https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=800&auto=format&fit=crop';
      }
      return 'https://images.unsplash.com/photo-1544025162-d76694265947?w=800&auto=format&fit=crop';
    }

    // 4. Pasta, pizza, Italian
    if (/פסטה|ספגטי|רביולי|ניוקי|לזניה|פנה|פיצה|ריזוטו|איטלקי|pasta|spaghetti|pizza|lasagna|ravioli|gnocchi/i.test(combined)) {
      if (/פיצה|pizza/i.test(combined)) {
        return 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=800&auto=format&fit=crop';
      }
      return 'https://images.unsplash.com/photo-1551183053-bf91a1d81141?w=800&auto=format&fit=crop';
    }

    // 5. Fish and Seafood
    if (/דג|דגים|סלמון|טונה|דניס|לברק|חריימה|שרימפס|פירות ים|fish|salmon|tuna|seafood/i.test(combined)) {
      return 'https://images.unsplash.com/photo-1519708227418-c8fd9a32b7a2?w=800&auto=format&fit=crop';
    }

    // 6. Salads and vegetables
    if (/סלט|ירקות|ירוק|בריאות|קינואה|טבולה|קצוץ|salad|veggie|healthy/i.test(combined)) {
      return 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=800&auto=format&fit=crop';
    }

    // 7. Soups and stews
    if (/מרק|נזיד|קדירה|מרקים|ראמן|soup|stew|ramen/i.test(combined)) {
      return 'https://images.unsplash.com/photo-1547592166-23ac45744acd?w=800&auto=format&fit=crop';
    }

    // 8. Bread, bakery, sandwiches, savoury pastries
    if (/לחם|חלה|פוקאצ|לחמני|באגט|בייגל|מאפה|טוסט|סנדוויץ|כריך|bread|bakery|focaccia|sandwich|toast|bagel/i.test(combined)) {
      if (/סנדוויץ|כריך|טוסט|באגט|sandwich/i.test(combined)) {
        return 'https://images.unsplash.com/photo-1528735602780-2552fd46c7af?w=800&auto=format&fit=crop';
      }
      return 'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=800&auto=format&fit=crop';
    }

    // 9. Breakfast, eggs, shakshuka
    if (/שקשוקה|ביצים|חביתה|אומלט|בוקר|ארוחת בוקר|breakfast|egg|shakshuka|omelet/i.test(combined)) {
      if (/שקשוקה|shakshuka/i.test(combined)) {
        return 'https://images.unsplash.com/photo-1590301157890-4810ed352733?w=800&auto=format&fit=crop';
      }
      return 'https://images.unsplash.com/photo-1525351484163-7529414344d8?w=800&auto=format&fit=crop';
    }

    // If no confident culinary category match, return undefined so neutral placeholder is rendered
    return undefined;
  }

  public async suggestIngredientSubstitutes({
    ingredientName,
    recipeTitle,
    kosherConstraint,
    activeFilter,
  }: {
    ingredientName: string;
    recipeTitle?: string;
    kosherConstraint?: string;
    activeFilter?: string;
  }): Promise<IngredientSubstituteItem[]> {
    const cleanName = ingredientName.trim();
    if (!cleanName) {
      throw new IngredientSubstituteAiError('AI_BAD_RESPONSE', 400, 'Ingredient name is required');
    }

    const bypassTestStub =
      process.env.MOCK_GEMINI_IN_TEST === '1' ||
      process.env.FORCE_LIVE_SUBSTITUTES_IN_TEST === '1';

    if (process.env.NODE_ENV === 'test' && !bypassTestStub) {
      const deterministic: IngredientSubstituteItem[] = [
        {
          substitute: `תחליף קרוב ל${cleanName}`,
          ratio: 'יחס 1:1',
          ratioMultiplier: 1,
          tags: ['closest'],
          note: 'שומר על מרקם וטעם קרובים למקור.',
          kosherCategory: kosherConstraint === 'meat' ? 'meat' : kosherConstraint === 'dairy' ? 'dairy' : 'parve',
        },
        {
          substitute: `גרסה קלה ובריאה ל${cleanName}`,
          ratio: '¾ מכמות המקור',
          ratioMultiplier: 0.75,
          tags: ['healthy', 'df', 'vegan'],
          note: 'מפחית שומן וקלוריות ושומר על עסיסיות.',
          kosherCategory: 'parve',
        },
      ];
      return IngredientSubstitutesArraySchema.parse(deterministic);
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    const openaiKey = process.env.OPENAI_API_KEY;

    if (!geminiKey && !openaiKey) {
      console.warn(`[LLM_PARSER] suggestIngredientSubstitutes failed for "${cleanName}": AI_NOT_CONFIGURED`);
      throw new IngredientSubstituteAiError('AI_NOT_CONFIGURED', 503, 'שירות ה-AI אינו מוגדר כרגע.');
    }

    const normalizedKosher = kosherConstraint?.trim().toLowerCase();
    const kosherInstruction =
      normalizedKosher && normalizedKosher !== 'unknown'
        ? `Kosher context of the recipe: "${normalizedKosher}" (STRICTLY respect kosher rules: ${
            normalizedKosher === 'parve'
              ? 'only suggest parve substitutes and NEVER dairy or meat'
              : normalizedKosher === 'meat'
                ? 'NEVER suggest dairy substitutes'
                : normalizedKosher === 'dairy'
                  ? 'NEVER suggest meat substitutes'
                  : 'prefer compatible options'
          }, and accurately tag each substitute kosherCategory).`
        : '';

    const prompt = [
      'You are an expert Israeli chef and culinary scientist.',
      `Suggest 1 to 5 practical culinary substitutes in Hebrew for the ingredient: "${cleanName}".`,
      recipeTitle ? `Recipe context: "${recipeTitle}".` : '',
      kosherInstruction,
      activeFilter?.trim()
        ? `Active user filter: "${activeFilter.trim()}" (prioritize substitutes matching this filter when possible).`
        : '',
      'Return ONLY valid JSON matching this exact structure (either a JSON array or {"substitutes": [...]}) with 1 to 5 items:',
      '[{',
      '  "substitute": "Hebrew name of substitute",',
      '  "ratio": "Clear Hebrew ratio description, e.g. יחס 1:1 or ¾ כוס לכל כוס",',
      '  "ratioMultiplier": 1,',
      '  "unitHint": "optional Hebrew unit if different from base, e.g. כפות",',
      '  "tags": ["closest" | "healthy" | "gf" | "df" | "vegan"],',
      '  "note": "Short Hebrew note on texture, sweetness, or baking adjustment",',
      '  "kosherCategory": "dairy" | "meat" | "parve" | "unsure"',
      '}]',
    ]
      .filter(Boolean)
      .join('\n');

    const normalizedFilter = activeFilter?.trim().toLowerCase();
    const validTagsSet = new Set(['closest', 'healthy', 'gf', 'df', 'vegan']);
    const validKosherSet = new Set(['dairy', 'meat', 'parve', 'unsure']);

    const parseAndValidateSubstitutes = (rawText: string): IngredientSubstituteItem[] => {
      const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      let parsed: any;
      try {
        parsed = this.safeJsonParse(cleaned);
      } catch {
        throw new IngredientSubstituteAiError(
          'AI_BAD_RESPONSE',
          502,
          'שירות ה-AI החזיר JSON לא תקין.'
        );
      }
      const list = Array.isArray(parsed) ? parsed : parsed?.substitutes;
      if (!Array.isArray(list)) {
        throw new IngredientSubstituteAiError(
          'AI_BAD_RESPONSE',
          502,
          'שירות ה-AI החזיר תשובה במבנה לא תקין.'
        );
      }

      const normalizedList = list.map((rawItem: any) => {
        if (!rawItem || typeof rawItem !== 'object') return rawItem;
        const rawMultiplier =
          typeof rawItem.ratioMultiplier === 'number' &&
          Number.isFinite(rawItem.ratioMultiplier) &&
          rawItem.ratioMultiplier > 0
            ? rawItem.ratioMultiplier
            : undefined;
        const rawUnitHint =
          typeof rawItem.unitHint === 'string' && rawItem.unitHint.trim().length > 0
            ? rawItem.unitHint.trim()
            : undefined;
        const rawTags = Array.isArray(rawItem.tags)
          ? rawItem.tags.filter((t: unknown) => typeof t === 'string' && validTagsSet.has(t))
          : [];
        const rawKosher =
          typeof rawItem.kosherCategory === 'string' && validKosherSet.has(rawItem.kosherCategory)
            ? rawItem.kosherCategory
            : 'unsure';
        return {
          substitute: typeof rawItem.substitute === 'string' ? rawItem.substitute.trim() : '',
          ratio: typeof rawItem.ratio === 'string' ? rawItem.ratio.trim() : '',
          ...(rawMultiplier !== undefined ? { ratioMultiplier: rawMultiplier } : {}),
          ...(rawUnitHint !== undefined ? { unitHint: rawUnitHint } : {}),
          tags: rawTags,
          note: typeof rawItem.note === 'string' ? rawItem.note.trim() : '',
          kosherCategory: rawKosher,
        };
      });

      const validItems = z.array(IngredientSubstituteItemSchema).safeParse(normalizedList);
      if (!validItems.success) {
        throw new IngredientSubstituteAiError(
          'AI_BAD_RESPONSE',
          502,
          'שירות ה-AI החזיר נתוני תחליפים לא תקינים.'
        );
      }

      const kosherFiltered = validItems.data.filter((item) => {
        if (!normalizedKosher || normalizedKosher === 'unknown') return true;
        if (normalizedKosher === 'parve') {
          return item.kosherCategory !== 'dairy' && item.kosherCategory !== 'meat';
        }
        if (normalizedKosher === 'meat') {
          return item.kosherCategory !== 'dairy';
        }
        if (normalizedKosher === 'dairy') {
          return item.kosherCategory !== 'meat';
        }
        return true;
      });

      if (kosherFiltered.length === 0) {
        throw new IngredientSubstituteAiError(
          'AI_BAD_RESPONSE',
          502,
          'לא נמצאו תחליפים תקינים התואמים למגבלות הכשרות.'
        );
      }

      const prioritized =
        normalizedFilter && validTagsSet.has(normalizedFilter)
          ? [...kosherFiltered].sort((a, b) => {
              const aMatch = a.tags.includes(normalizedFilter as any) ? 1 : 0;
              const bMatch = b.tags.includes(normalizedFilter as any) ? 1 : 0;
              return bMatch - aMatch;
            })
          : kosherFiltered;

      const finalResult = IngredientSubstitutesArraySchema.safeParse(prioritized.slice(0, 5));
      if (!finalResult.success) {
        throw new IngredientSubstituteAiError(
          'AI_BAD_RESPONSE',
          502,
          'שירות ה-AI החזיר נתוני תחליפים לא תקינים.'
        );
      }

      return finalResult.data;
    };

    const isTimeoutError = (err: any): boolean =>
      err?.name === 'TimeoutError' ||
      err?.name === 'AbortError' ||
      (typeof err?.message === 'string' && /timeout|aborted/i.test(err.message));

    const parseRetryAfterSeconds = (res: Response): number => {
      const header = res.headers?.get?.('retry-after');
      if (!header) return 10;
      const trimmed = header.trim();
      if (/^\d+$/.test(trimmed)) {
        const secs = Number(trimmed);
        return secs > 0 ? secs : 1;
      }
      const dateMs = Date.parse(trimmed);
      if (!Number.isNaN(dateMs)) {
        const secs = Math.ceil((dateMs - Date.now()) / 1000);
        return secs > 0 ? secs : 1;
      }
      return 10;
    };

    const substituteResponseSchema = {
      type: 'object',
      properties: {
        substitutes: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          items: {
            type: 'object',
            properties: {
              substitute: { type: 'string' },
              ratio: { type: 'string' },
              ratioMultiplier: { type: 'number' },
              unitHint: { type: 'string' },
              tags: {
                type: 'array',
                items: {
                  type: 'string',
                  enum: ['closest', 'healthy', 'gf', 'df', 'vegan'],
                },
              },
              note: { type: 'string' },
              kosherCategory: {
                type: 'string',
                enum: ['dairy', 'meat', 'parve', 'unsure'],
              },
            },
            required: ['substitute', 'ratio', 'tags', 'note', 'kosherCategory'],
          },
        },
      },
      required: ['substitutes'],
    };

    let lastErr: IngredientSubstituteAiError | null = null;
    const PER_ATTEMPT_TIMEOUT_MS = 8000;
    const RETRY_BACKOFF_MS = 400;

    if (geminiKey) {
      const modelsToTry = await resolveGeminiModelsToTry(geminiKey);

      for (const model of modelsToTry) {
        for (let attempt = 0; attempt < 2; attempt++) {
          let retryable = false;
          try {
            const generationConfig: Record<string, any> = {
              responseMimeType: 'application/json',
              responseSchema: substituteResponseSchema,
            };
            if (shouldDisableThinkingForModel(model)) {
              generationConfig.thinkingConfig = { thinkingBudget: 0 };
            }

            const res = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{ parts: [{ text: prompt }] }],
                  generationConfig,
                }),
                signal: AbortSignal.timeout(PER_ATTEMPT_TIMEOUT_MS),
              }
            );

            if (!res.ok) {
              const errText = await res.text();
              if (res.status === 429) {
                retryable = true;
                throw new IngredientSubstituteAiError(
                  'AI_RATE_LIMITED',
                  429,
                  'שירות ה-AI עמוס כרגע. נסו שוב בעוד מספר שניות.',
                  parseRetryAfterSeconds(res)
                );
              }
              if (res.status >= 500) {
                retryable = true;
                throw new IngredientSubstituteAiError(
                  'AI_UPSTREAM_ERROR',
                  502,
                  `Gemini ${model} HTTP ${res.status}: ${errText.slice(0, 200)}`
                );
              }
              throw new IngredientSubstituteAiError(
                'AI_UPSTREAM_ERROR',
                502,
                `Gemini ${model} HTTP ${res.status}: ${errText.slice(0, 200)}`
              );
            }

            const data = (await res.json()) as any;
            const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
            if (!rawJson) {
              throw new IngredientSubstituteAiError(
                'AI_BAD_RESPONSE',
                502,
                `Gemini ${model} returned empty response`
              );
            }

            return parseAndValidateSubstitutes(rawJson);
          } catch (err: any) {
            let classified: IngredientSubstituteAiError;
            if (err instanceof IngredientSubstituteAiError) {
              classified = err;
            } else if (isTimeoutError(err)) {
              retryable = true;
              classified = new IngredientSubstituteAiError(
                'AI_TIMEOUT',
                504,
                'הבקשה להצעת תחליפים ארכה זמן רב מדי. נסו שוב.'
              );
            } else if (err instanceof SyntaxError) {
              classified = new IngredientSubstituteAiError(
                'AI_BAD_RESPONSE',
                502,
                'שירות ה-AI החזיר JSON לא תקין.'
              );
            } else {
              if (this.isTransientLlmError(err)) {
                retryable = true;
              }
              classified = new IngredientSubstituteAiError(
                'AI_UPSTREAM_ERROR',
                502,
                err?.message || 'שגיאה בתקשורת מול שירות ה-AI.'
              );
            }

            lastErr = classified;
            console.warn(
              `[LLM_PARSER] suggestIngredientSubstitutes Gemini ${model} (attempt ${attempt + 1}/2) failed for "${cleanName}": ${classified.code}`
            );

            if (retryable && attempt === 0) {
              await new Promise((resolve) => setTimeout(resolve, RETRY_BACKOFF_MS));
              continue;
            }
            break;
          }
        }
      }
    }

    if (openaiKey) {
      for (let attempt = 0; attempt < 2; attempt++) {
        let retryable = false;
        try {
          const res = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${openaiKey}`,
            },
            body: JSON.stringify({
              model: 'gpt-4o-mini',
              response_format: { type: 'json_object' },
              messages: [
                {
                  role: 'system',
                  content:
                    'You are an expert Israeli chef. Return a JSON object {"substitutes": [...]} with 1 to 5 Hebrew ingredient substitutes.',
                },
                { role: 'user', content: prompt },
              ],
            }),
            signal: AbortSignal.timeout(PER_ATTEMPT_TIMEOUT_MS),
          });

          if (!res.ok) {
            const errText = await res.text();
            if (res.status === 429) {
              retryable = true;
              throw new IngredientSubstituteAiError(
                'AI_RATE_LIMITED',
                429,
                'שירות ה-AI עמוס כרגע. נסו שוב בעוד מספר שניות.',
                parseRetryAfterSeconds(res)
              );
            }
            if (res.status >= 500) {
              retryable = true;
            }
            throw new IngredientSubstituteAiError(
              'AI_UPSTREAM_ERROR',
              502,
              `OpenAI HTTP ${res.status}: ${errText.slice(0, 200)}`
            );
          }

          const data = (await res.json()) as any;
          const rawContent = data.choices?.[0]?.message?.content;
          if (!rawContent) {
            throw new IngredientSubstituteAiError(
              'AI_BAD_RESPONSE',
              502,
              'OpenAI returned empty response'
            );
          }

          return parseAndValidateSubstitutes(rawContent);
        } catch (err: any) {
          let classified: IngredientSubstituteAiError;
          if (err instanceof IngredientSubstituteAiError) {
            classified = err;
          } else if (isTimeoutError(err)) {
            retryable = true;
            classified = new IngredientSubstituteAiError(
              'AI_TIMEOUT',
              504,
              'הבקשה להצעת תחליפים ארכה זמן רב מדי. נסו שוב.'
            );
          } else if (err instanceof SyntaxError) {
            classified = new IngredientSubstituteAiError(
              'AI_BAD_RESPONSE',
              502,
              'שירות ה-AI החזיר JSON לא תקין.'
            );
          } else {
            if (this.isTransientLlmError(err)) {
              retryable = true;
            }
            classified = new IngredientSubstituteAiError(
              'AI_UPSTREAM_ERROR',
              502,
              err?.message || 'שגיאה בתקשורת מול שירות ה-AI.'
            );
          }

          lastErr = classified;
          console.warn(
            `[LLM_PARSER] suggestIngredientSubstitutes OpenAI (attempt ${attempt + 1}/2) failed for "${cleanName}": ${classified.code}`
          );

          if (retryable && attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, RETRY_BACKOFF_MS));
            continue;
          }
          break;
        }
      }
    }

    throw (
      lastErr ||
      new IngredientSubstituteAiError(
        'AI_UPSTREAM_ERROR',
        502,
        'שירות הצעות התחליפים אינו זמין כרגע. נסו שוב מאוחר יותר.'
      )
    );
  }
}

export type IngredientSubstituteAiErrorCode =
  | 'AI_NOT_CONFIGURED'
  | 'AI_RATE_LIMITED'
  | 'AI_UPSTREAM_ERROR'
  | 'AI_TIMEOUT'
  | 'AI_BAD_RESPONSE'
  | 'AUTH_REQUIRED';

export class IngredientSubstituteAiError extends Error {
  public readonly code: IngredientSubstituteAiErrorCode;
  public readonly statusCode: number;
  public readonly retryAfterSeconds?: number;

  constructor(
    code: IngredientSubstituteAiErrorCode,
    statusCode: number,
    message: string,
    retryAfterSeconds?: number
  ) {
    super(message);
    this.name = 'IngredientSubstituteAiError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export const IngredientSubstituteTagSchema = z.enum(['closest', 'healthy', 'gf', 'df', 'vegan']);

export const IngredientSubstituteItemSchema = z.object({
  substitute: z.string().trim().min(1),
  ratio: z.string().trim().min(1),
  ratioMultiplier: z.number().positive().optional(),
  unitHint: z.string().trim().min(1).optional(),
  tags: z.array(IngredientSubstituteTagSchema).default([]),
  note: z.string().trim().min(1),
  kosherCategory: z.enum(['dairy', 'meat', 'parve', 'unsure']).default('unsure'),
});

export const IngredientSubstitutesArraySchema = z
  .array(IngredientSubstituteItemSchema)
  .min(1)
  .max(5);

export type IngredientSubstituteItem = z.infer<typeof IngredientSubstituteItemSchema>;
