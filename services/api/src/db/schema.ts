import { pgTable, varchar, text, boolean, integer, timestamp, jsonb, index, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const users = pgTable('users', {
  id: varchar('id', { length: 128 }).primaryKey(),
  googleId: varchar('google_id', { length: 255 }).unique(),
  email: varchar('email', { length: 255 }).notNull(),
  name: varchar('name', { length: 255 }),
  avatarUrl: text('avatar_url'),
  isPro: boolean('is_pro').default(false).notNull(),
  proTier: varchar('pro_tier', { length: 50 }).default('free').notNull(),
  proExpiresAt: timestamp('pro_expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const recipes = pgTable('recipes', {
  id: varchar('id', { length: 128 }).primaryKey(),
  userId: varchar('user_id', { length: 128 }).references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  description: text('description'),
  sourceUrl: text('source_url'),
  platform: varchar('platform', { length: 50 }).notNull(),
  category: varchar('category', { length: 100 }).default('כללי').notNull(),
  imageUrl: text('image_url'),
  servings: integer('servings').default(4),
  prepTimeMinutes: integer('prep_time_minutes'),
  cookTimeMinutes: integer('cook_time_minutes'),
  totalTimeMinutes: integer('total_time_minutes'),
  difficulty: varchar('difficulty', { length: 50 }),
  nutrition: jsonb('nutrition'),
  ingredients: jsonb('ingredients').notNull(),
  instructions: jsonb('instructions').notNull(),
  tags: jsonb('tags').notNull().default([]),
  isBookmarked: boolean('is_bookmarked').default(false).notNull(),
  isPinned: boolean('is_pinned').default(false).notNull(),
  isArchived: boolean('is_archived').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdIdx: index('recipes_user_id_idx').on(table.userId),
  sourceUrlIdx: index('recipes_source_url_idx').on(table.sourceUrl),
  userPinnedCreatedIdx: index('recipes_user_pinned_created_idx').on(table.userId, table.isPinned, table.createdAt),
}));

export const usageLimits = pgTable('usage_limits', {
  id: varchar('id', { length: 128 }).primaryKey(),
  userId: varchar('user_id', { length: 128 }).references(() => users.id, { onDelete: 'cascade' }).notNull(),
  periodYearMonth: varchar('period_year_month', { length: 7 }).notNull(), // e.g. "2026-11"
  extractionsCount: integer('extractions_count').default(0).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userPeriodUniqueIdx: uniqueIndex('usage_user_period_idx').on(table.userId, table.periodYearMonth),
  userIdIdx: index('usage_limits_user_id_idx').on(table.userId),
}));

export const globalRecipesCache = pgTable('global_recipes_cache', {
  id: varchar('id', { length: 128 }).primaryKey(),
  normalizedUrl: text('normalized_url').notNull().unique(),
  recipeData: jsonb('recipe_data').notNull(),
  hitCount: integer('hit_count').default(1).notNull(),
  lastHitAt: timestamp('last_hit_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  normalizedUrlUniqueIdx: uniqueIndex('global_cache_url_unique_idx').on(table.normalizedUrl),
  hitCountIdx: index('global_recipes_cache_hit_count_idx').on(table.hitCount),
}));

export const promoCodes = pgTable('promo_codes', {
  id: varchar('id', { length: 128 }).primaryKey(),
  code: varchar('code', { length: 64 }).notNull().unique(),
  discountType: varchar('discount_type', { length: 50 }).default('lifetime_pro').notNull(),
  maxUses: integer('max_uses'), // null = unlimited
  usedCount: integer('used_count').default(0).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  codeIdx: uniqueIndex('promo_code_idx').on(table.code),
}));

export const vipEmails = pgTable('vip_emails', {
  id: varchar('id', { length: 128 }).primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  tier: varchar('tier', { length: 50 }).default('family_vip').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  emailIdx: uniqueIndex('vip_email_idx').on(table.email),
}));

export const userEntitlements = pgTable('user_entitlements', {
  userId: varchar('user_id', { length: 128 }).primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  plan: varchar('plan', { length: 32 }).notNull().default('free'), // 'free' | 'pro_monthly' | 'pro_yearly' | 'pro_vip'
  status: varchar('status', { length: 32 }).notNull().default('expired'), // 'active' | 'canceled' | 'expired'
  source: varchar('source', { length: 32 }).notNull().default('billing'), // 'billing' | 'vip'
  provider: varchar('provider', { length: 32 }).default('cardcom'), // 'cardcom' | 'payplus' | 'test' | 'vip'
  providerRecurringId: varchar('provider_recurring_id', { length: 255 }),
  renewsAt: timestamp('renews_at', { withTimezone: true }),
  canceledAt: timestamp('canceled_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const billingEvents = pgTable('billing_events', {
  eventId: varchar('event_id', { length: 255 }).primaryKey(),
  provider: varchar('provider', { length: 32 }).notNull(),
  eventType: varchar('event_type', { length: 64 }).notNull(),
  userId: varchar('user_id', { length: 128 }),
  plan: varchar('plan', { length: 32 }),
  providerRecurringId: varchar('provider_recurring_id', { length: 255 }),
  status: varchar('status', { length: 32 }).notNull(),
  rawPayload: jsonb('raw_payload'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userIdx: index('idx_billing_events_user_id').on(table.userId),
}));

// --- Growth Engine Phase A: Sharing & Attribution ---

export const shareLinks = pgTable('share_links', {
  id: varchar('id', { length: 128 }).primaryKey(),
  ownerUserId: varchar('owner_user_id', { length: 128 }).notNull(),
  type: varchar('type', { length: 32 }).notNull(), // 'recipe' | 'book'
  tokenHash: varchar('token_hash', { length: 128 }).notNull().unique(),
  status: varchar('status', { length: 32 }).default('active').notNull(), // 'active' | 'revoked'
  snapshotVersion: integer('snapshot_version').default(1).notNull(),
  currentSnapshotId: varchar('current_snapshot_id', { length: 128 }).notNull(),
  sourceRecipeId: varchar('source_recipe_id', { length: 128 }),
  ogConsent: boolean('og_consent').default(false).notNull(),
  sharerDisplayName: varchar('sharer_display_name', { length: 255 }),
  bookTitle: text('book_title'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  lastViewedAt: timestamp('last_viewed_at', { withTimezone: true }),
}, (table) => ({
  tokenHashIdx: uniqueIndex('share_links_token_hash_idx').on(table.tokenHash),
  ownerIdx: index('share_links_owner_user_idx').on(table.ownerUserId),
  sourceRecipeIdx: index('share_links_source_recipe_idx').on(table.sourceRecipeId),
}));

export const shareSnapshots = pgTable('share_snapshots', {
  id: varchar('id', { length: 128 }).primaryKey(),
  shareId: varchar('share_id', { length: 128 }).references(() => shareLinks.id, { onDelete: 'cascade' }).notNull(),
  snapshotVersion: integer('snapshot_version').default(1).notNull(),
  payload: jsonb('payload').notNull(),
  recipeCount: integer('recipe_count').default(1).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  shareVersionIdx: index('share_snapshots_share_version_idx').on(table.shareId, table.snapshotVersion),
}));

export const savedRecipeOrigins = pgTable('saved_recipe_origins', {
  id: varchar('id', { length: 128 }).primaryKey(),
  recipientUserId: varchar('recipient_user_id', { length: 128 }).notNull(),
  savedRecipeId: varchar('saved_recipe_id', { length: 128 }).notNull(),
  sourceShareId: varchar('source_share_id', { length: 128 }).notNull(),
  sourceSnapshotId: varchar('source_snapshot_id', { length: 128 }).notNull(),
  sourceSnapshotVersion: integer('source_snapshot_version').notNull(),
  sourceRecipeId: varchar('source_recipe_id', { length: 128 }).notNull(),
  idempotencyKey: varchar('idempotency_key', { length: 255 }),
  savedAt: timestamp('saved_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  recipientOriginIdx: index('saved_origins_recipient_share_recipe_idx').on(table.recipientUserId, table.sourceShareId, table.sourceRecipeId),
}));

export const shareReports = pgTable('share_reports', {
  id: varchar('id', { length: 128 }).primaryKey(),
  shareId: varchar('share_id', { length: 128 }).notNull(),
  reason: varchar('reason', { length: 128 }).notNull(),
  details: text('details'),
  reporterIpHash: varchar('reporter_ip_hash', { length: 128 }),
  status: varchar('status', { length: 32 }).default('open').notNull(), // 'open' | 'resolved' | 'dismissed'
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
}, (table) => ({
  shareIdx: index('share_reports_share_id_idx').on(table.shareId),
}));

export const analyticsEvents = pgTable('analytics_events', {
  id: varchar('id', { length: 128 }).primaryKey(),
  eventName: varchar('event_name', { length: 64 }).notNull(),
  opaqueUserId: varchar('opaque_user_id', { length: 128 }),
  shareId: varchar('share_id', { length: 128 }),
  snapshotVersion: integer('snapshot_version'),
  merchantId: varchar('merchant_id', { length: 64 }),
  clickId: varchar('click_id', { length: 128 }),
  metadata: jsonb('metadata').notNull().default({}),
  isBot: boolean('is_bot').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  eventCreatedIdx: index('analytics_events_name_created_idx').on(table.eventName, table.createdAt),
}));

// --- Growth Engine Phase B: Merchants & Affiliate Foundation ---

export const merchants = pgTable('merchants', {
  id: varchar('id', { length: 64 }).primaryKey(),
  displayName: varchar('display_name', { length: 255 }).notNull(),
  status: varchar('status', { length: 32 }).default('disabled').notNull(), // 'disabled' | 'referral_only' | 'affiliate_active'
  killSwitch: boolean('kill_switch').default(false).notNull(),
  displayOrder: integer('display_order').default(1).notNull(),
  searchUrlTemplate: text('search_url_template').notNull(),
  allowedDomains: jsonb('allowed_domains').notNull().default([]),
  utmTemplate: jsonb('utm_template').notNull().default({}),
  maxItemsPerLink: integer('max_items_per_link').default(1).notNull(),
  commercialAgreement: jsonb('commercial_agreement'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const merchantSampleChecks = pgTable('merchant_sample_checks', {
  id: varchar('id', { length: 128 }).primaryKey(),
  merchantId: varchar('merchant_id', { length: 64 }).references(() => merchants.id, { onDelete: 'cascade' }).notNull(),
  testedQueries: jsonb('tested_queries').notNull(),
  sampleUrls: jsonb('sample_urls').notNull(),
  verifiedBy: varchar('verified_by', { length: 128 }).notNull(),
  notes: text('notes'),
  passed: boolean('passed').default(false).notNull(),
  checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
});

export const merchantAuditLogs = pgTable('merchant_audit_logs', {
  id: varchar('id', { length: 128 }).primaryKey(),
  merchantId: varchar('merchant_id', { length: 64 }).notNull(),
  action: varchar('action', { length: 64 }).notNull(),
  actor: varchar('actor', { length: 128 }).notNull(),
  previousState: jsonb('previous_state').notNull(),
  nextState: jsonb('next_state').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const ingredientMappings = pgTable('ingredient_mappings', {
  id: varchar('id', { length: 128 }).primaryKey(),
  normalizedName: varchar('normalized_name', { length: 255 }).notNull(),
  merchantId: varchar('merchant_id', { length: 64 }).references(() => merchants.id, { onDelete: 'cascade' }).notNull(),
  sku: varchar('sku', { length: 128 }).notNull(),
  productName: text('product_name').notNull(),
  productUrl: text('product_url').notNull(),
  source: varchar('source', { length: 32 }).default('manual').notNull(), // 'manual' | 'auto'
  isLocked: boolean('is_locked').default(false).notNull(),
  active: boolean('active').default(true).notNull(),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  nameMerchantIdx: index('ingredient_mappings_name_merchant_idx').on(table.normalizedName, table.merchantId),
}));

// --- Supermarket Price Transparency & Catalog Matching ---

export const chainProducts = pgTable('chain_products', {
  id: varchar('id', { length: 128 }).primaryKey(),
  chain: varchar('chain', { length: 64 }).notNull(), // 'shufersal' | 'rami_levy' | 'hazi_hinam'
  chainId: varchar('chain_id', { length: 64 }).notNull(),
  storeId: varchar('store_id', { length: 64 }).default('default').notNull(),
  itemCode: varchar('item_code', { length: 128 }).notNull(),
  barcode: varchar('barcode', { length: 64 }),
  name: text('name').notNull(),
  normalizedName: text('normalized_name').notNull(),
  manufacturer: text('manufacturer'),
  price: varchar('price', { length: 32 }).notNull(),
  unitQty: varchar('unit_qty', { length: 64 }),
  fileDate: varchar('file_date', { length: 32 }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  chainItemIdx: uniqueIndex('chain_products_chain_item_idx').on(table.chain, table.itemCode),
  normalizedNameIdx: index('chain_products_normalized_name_idx').on(table.normalizedName),
  chainNameIdx: index('chain_products_chain_name_idx').on(table.chain, table.name),
}));

export const chainImportRuns = pgTable('chain_import_runs', {
  id: varchar('id', { length: 128 }).primaryKey(),
  chain: varchar('chain', { length: 64 }).notNull(),
  storeId: varchar('store_id', { length: 64 }),
  source: varchar('source', { length: 32 }).default('auto_download').notNull(), // 'auto_download' | 'manual_upload'
  status: varchar('status', { length: 32 }).default('running').notNull(), // 'running' | 'success' | 'failed'
  fileName: varchar('file_name', { length: 255 }),
  fileDate: varchar('file_date', { length: 32 }),
  rowsImported: integer('rows_imported').default(0).notNull(),
  error: text('error'),
  startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
}, (table) => ({
  chainRunsIdx: index('chain_import_runs_chain_idx').on(table.chain, table.startedAt),
}));

// Alias for catalog sync runs
export const catalogSyncRuns = chainImportRuns;

export const catalogUploadChunks = pgTable('catalog_upload_chunks', {
  id: varchar('id', { length: 128 }).primaryKey(),
  uploadId: varchar('upload_id', { length: 128 }).notNull(),
  chunkIndex: integer('chunk_index').notNull(),
  totalChunks: integer('total_chunks').notNull(),
  data: text('data').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  uploadChunkIdx: index('catalog_upload_chunks_idx').on(table.uploadId, table.chunkIndex),
}));

export const chainCatalogConfigs = pgTable('chain_catalog_configs', {
  chainKey: varchar('chain_key', { length: 64 }).primaryKey(),
  chainId: varchar('chain_id', { length: 64 }).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  enabled: boolean('enabled').default(true).notNull(),
  preferredStoreId: varchar('preferred_store_id', { length: 64 }).notNull(),
  lastSyncAt: timestamp('last_sync_at', { withTimezone: true }),
  lastFile: varchar('last_file', { length: 255 }),
  lastItemCount: integer('last_item_count').default(0).notNull(),
  notes: text('notes'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const ingredientMappingSuggestions = pgTable('ingredient_mapping_suggestions', {
  id: varchar('id', { length: 128 }).primaryKey(),
  ingredientId: varchar('ingredient_id', { length: 128 }),
  ingredientName: varchar('ingredient_name', { length: 255 }).notNull(),
  chain: varchar('chain', { length: 64 }).notNull(),
  itemCode: varchar('item_code', { length: 128 }).notNull(),
  productName: text('product_name').notNull(),
  productUrl: text('product_url'),
  price: varchar('price', { length: 32 }),
  confidence: integer('confidence').default(0).notNull(), // 0 - 100
  method: varchar('method', { length: 32 }).default('exact').notNull(), // 'exact' | 'similarity' | 'gemini' | 'manual'
  status: varchar('status', { length: 32 }).default('pending').notNull(), // 'pending' | 'approved' | 'rejected'
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  statusIdx: index('mapping_suggestions_status_idx').on(table.status),
  ingredientChainIdx: index('mapping_suggestions_ing_chain_idx').on(table.ingredientName, table.chain),
}));

export const affiliateClickTokens = pgTable('affiliate_click_tokens', {
  token: varchar('token', { length: 128 }).primaryKey(),
  merchantId: varchar('merchant_id', { length: 64 }).notNull(),
  normalizedQuery: text('normalized_query').notNull(),
  destinationUrl: text('destination_url').notNull(),
  shareId: varchar('share_id', { length: 128 }),
  recipeId: varchar('recipe_id', { length: 128 }),
  disclosureMode: varchar('disclosure_mode', { length: 32 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const conversionLedger = pgTable('conversion_ledger', {
  id: varchar('id', { length: 128 }).primaryKey(),
  partner: varchar('partner', { length: 64 }).notNull(),
  orderId: varchar('order_id', { length: 128 }).notNull(),
  clickId: varchar('click_id', { length: 128 }).notNull(),
  status: varchar('status', { length: 64 }).notNull(),
  replayKey: varchar('replay_key', { length: 255 }).notNull().unique(),
  payload: jsonb('payload').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// --- v2.1.0: Curated Recipes Showcase, Collections & User Preferences ---

export const curatedRecipes = pgTable('curated_recipes', {
  id: varchar('id', { length: 128 }).primaryKey(),
  slug: varchar('slug', { length: 255 }).notNull().unique(),
  recipePayload: jsonb('recipe_payload').notNull(),
  coverImage: text('cover_image'),
  collectionIds: jsonb('collection_ids').notNull().default([]),
  tags: jsonb('tags').notNull().default([]),
  sortOrder: integer('sort_order').default(0).notNull(),
  published: boolean('published').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  publishedSortIdx: index('curated_recipes_published_sort_idx').on(table.published, table.sortOrder),
}));

export const collections = pgTable('collections', {
  id: varchar('id', { length: 128 }).primaryKey(),
  slug: varchar('slug', { length: 255 }).notNull().unique(),
  scope: varchar('scope', { length: 32 }).default('curated').notNull(),
  ownerUserId: varchar('owner_user_id', { length: 128 }),
  starterKey: text('starter_key'),
  name: varchar('name', { length: 120 }).notNull(),
  subtitle: varchar('subtitle', { length: 80 }),
  description: text('description'),
  icon: varchar('icon', { length: 64 }).default('🍽️').notNull(),
  coverImage: text('cover_image'),
  colorGradient: varchar('color_gradient', { length: 160 }).default('linear-gradient(135deg, #5E7259 0%, #4A5D46 100%)').notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  published: boolean('published').default(false).notNull(),
  recipeIds: jsonb('recipe_ids').notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  scopeOwnerIdx: index('collections_scope_owner_idx').on(table.scope, table.ownerUserId, table.sortOrder),
  ownerStarterKeyUniqueIdx: uniqueIndex('collections_owner_starter_key_unique_idx')
    .on(table.ownerUserId, table.starterKey)
    .where(sql`${table.scope} = 'user' AND ${table.ownerUserId} IS NOT NULL AND ${table.starterKey} IS NOT NULL`),
}));

export const curatedSettings = pgTable('curated_settings', {
  id: varchar('id', { length: 64 }).primaryKey(),
  ownerName: varchar('owner_name', { length: 120 }).default('מהמטבח של הבעלים').notNull(),
  ownerLogoText: varchar('owner_logo_text', { length: 120 }).default('מהמטבח של הבעלים').notNull(),
  ownerBadgeEmoji: varchar('owner_badge_emoji', { length: 16 }).default('👨‍🍳').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const userPreferences = pgTable('user_preferences', {
  userId: varchar('user_id', { length: 128 }).primaryKey(),
  viewMode: varchar('view_mode', { length: 24 }).default('collections').notNull(),
  onboardingCompleted: boolean('onboarding_completed').default(false).notNull(),
  onboardingStep: integer('onboarding_step').default(0).notNull(),
  autoGroupSuggestionsEnabled: boolean('auto_group_suggestions_enabled').notNull().default(true),
  dismissedGroupSuggestions: jsonb('dismissed_group_suggestions').$type<string[]>().notNull().default([]),
  movedOutGroupSignals: jsonb('moved_out_group_signals').$type<Record<string, string[]>>().notNull().default({}),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// --- v2.5.0: Shared Recipe Ratings (1-5 Stars) ---

export const recipeRatings = pgTable('recipe_ratings', {
  id: text('id').primaryKey(),
  recipeId: text('recipe_id').notNull(),
  userId: text('user_id').notNull(),
  stars: integer('stars').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  recipeUserUniqueIdx: uniqueIndex('recipe_ratings_recipe_user_unique_idx').on(table.recipeId, table.userId),
  recipeIdIdx: index('recipe_ratings_recipe_id_idx').on(table.recipeId),
}));

// --- v2.5.3: Durable Recipe Deletion Tombstones ---

export const recipeTombstones = pgTable('recipe_tombstones', {
  id: varchar('id', { length: 128 }).primaryKey(),
  userId: varchar('user_id', { length: 128 }).references(() => users.id, { onDelete: 'cascade' }).notNull(),
  recipeId: varchar('recipe_id', { length: 128 }).notNull(),
  sourceUrlHash: varchar('source_url_hash', { length: 64 }),
  deletedAt: timestamp('deleted_at', { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
  userRecipeUniqueIdx: uniqueIndex('recipe_tombstones_user_recipe_unique_idx').on(table.userId, table.recipeId),
  userSourceUrlHashIdx: index('recipe_tombstones_user_url_hash_idx').on(table.userId, table.sourceUrlHash),
}));

export type User = typeof users.$inferSelect;
export type UserEntitlementRow = typeof userEntitlements.$inferSelect;
export type NewUserEntitlementRow = typeof userEntitlements.$inferInsert;
export type BillingEventRow = typeof billingEvents.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type DbRecipe = typeof recipes.$inferSelect;
export type NewDbRecipe = typeof recipes.$inferInsert;
export type UsageLimit = typeof usageLimits.$inferSelect;
export type GlobalRecipeCache = typeof globalRecipesCache.$inferSelect;
export type PromoCode = typeof promoCodes.$inferSelect;
export type NewPromoCode = typeof promoCodes.$inferInsert;
export type VipEmail = typeof vipEmails.$inferSelect;
export type NewVipEmail = typeof vipEmails.$inferInsert;
export type RecipeRatingRow = typeof recipeRatings.$inferSelect;
export type NewRecipeRatingRow = typeof recipeRatings.$inferInsert;
export type RecipeTombstoneRow = typeof recipeTombstones.$inferSelect;
export type NewRecipeTombstoneRow = typeof recipeTombstones.$inferInsert;



