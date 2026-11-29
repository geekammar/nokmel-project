import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const userStatus = pgEnum("user_status", ["active", "disabled"]);
export const storeStatus = pgEnum("store_status", ["draft", "active", "suspended"]);
export const membershipRole = pgEnum("membership_role", ["owner", "member"]);
export const membershipStatus = pgEnum("membership_status", ["active", "revoked"]);
export const storeLocale = pgEnum("store_locale", ["ar", "en"]);
export const storeCurrency = pgEnum("store_currency", ["EGP"]);
export const productStatus = pgEnum("product_status", ["draft", "published", "archived"]);
export const mediaKind = pgEnum("media_kind", ["store_cover", "product_image"]);
export const mediaVisibility = pgEnum("media_visibility", ["private", "public"]);
export const channelProvider = pgEnum("channel_provider", ["telegram"]);
export const channelConnectionStatus = pgEnum("channel_connection_status", [
  "linking",
  "active",
  "suspended",
]);
export const channelLinkState = pgEnum("channel_link_state", [
  "awaiting_telegram",
  "candidate_recorded",
  "confirmed",
  "expired",
  "ambiguous",
  "superseded",
]);
export const channelUpdateKind = pgEnum("channel_update_kind", ["link", "browse"]);
export const channelUpdateStatus = pgEnum("channel_update_status", [
  "delivering",
  "processed",
  "failed",
  "abandoned",
]);
export const channelView = pgEnum("channel_view", ["home", "results", "product"]);
export const channelInputState = pgEnum("channel_input_state", ["none", "search", "ask_seller"]);
export const channelMessageKind = pgEnum("channel_message_kind", ["text", "photo"]);
export const channelInquiryStatus = pgEnum("channel_inquiry_status", [
  "pending",
  "sent",
  "unknown",
  "failed",
]);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
    status: userStatus("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    disabledAt: timestamp("disabled_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("users_email_unique").on(table.email)],
);

export const stores = pgTable(
  "stores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    status: storeStatus("status").notNull().default("draft"),
    nameAr: text("name_ar").notNull().default(""),
    nameEn: text("name_en").notNull().default(""),
    greetingAr: text("greeting_ar").notNull().default(""),
    greetingEn: text("greeting_en").notNull().default(""),
    supportPhone: text("support_phone").notNull().default(""),
    defaultLocale: storeLocale("default_locale").notNull().default("ar"),
    currency: storeCurrency("currency").notNull().default("EGP"),
    coverMediaId: uuid("cover_media_id"),
    settingsRevision: integer("settings_revision").notNull().default(0),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("stores_created_at_id_idx").on(table.createdAt, table.id),
    check("stores_settings_revision_nonnegative", sql`${table.settingsRevision} >= 0`),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: membershipRole("role").notNull(),
    status: membershipStatus("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("memberships_store_user_unique").on(table.storeId, table.userId),
    index("memberships_user_idx").on(table.userId),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: membershipRole("role").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
  },
  (table) => [
    uniqueIndex("invitations_token_hash_unique").on(table.tokenHash),
    index("invitations_store_created_idx").on(table.storeId, table.createdAt),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    csrfTokenHash: text("csrf_token_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_unique").on(table.tokenHash),
    index("sessions_user_idx").on(table.userId),
  ],
);

export const authThrottles = pgTable("auth_throttles", {
  keyHash: text("key_hash").primaryKey(),
  attempts: integer("attempts").notNull().default(0),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull(),
  blockedUntil: timestamp("blocked_until", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
});

export const operationKeys = pgTable(
  "operation_keys",
  {
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    operation: text("operation").notNull(),
    key: text("key").notNull(),
    result: jsonb("result").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.actorUserId, table.operation, table.key] })],
);


export const storeShippingZones = pgTable(
  "store_shipping_zones",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en").notNull(),
    feeMinor: integer("fee_minor").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    revision: integer("revision").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("store_shipping_zones_store_id_unique").on(table.storeId, table.id),
    index("store_shipping_zones_store_idx").on(table.storeId, table.createdAt, table.id),
    check("store_shipping_zones_fee_nonnegative", sql`${table.feeMinor} >= 0`),
    check("store_shipping_zones_revision_nonnegative", sql`${table.revision} >= 0`),
  ],
);

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    revision: integer("revision").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("categories_store_slug_unique").on(table.storeId, table.slug),
    unique("categories_store_id_unique").on(table.storeId, table.id),
    index("categories_store_created_idx").on(table.storeId, table.createdAt, table.id),
    check("categories_revision_nonnegative", sql`${table.revision} >= 0`),
  ],
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id").notNull(),
    slug: text("slug").notNull(),
    nameAr: text("name_ar").notNull(),
    nameEn: text("name_en").notNull(),
    descriptionAr: text("description_ar").notNull().default(""),
    descriptionEn: text("description_en").notNull().default(""),
    status: productStatus("status").notNull().default("draft"),
    revision: integer("revision").notNull().default(0),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("products_store_slug_unique").on(table.storeId, table.slug),
    unique("products_store_id_unique").on(table.storeId, table.id),
    index("products_store_status_created_idx").on(table.storeId, table.status, table.createdAt, table.id),
    index("products_store_updated_idx").on(table.storeId, table.updatedAt, table.id),
    check("products_revision_nonnegative", sql`${table.revision} >= 0`),
    foreignKey({
      name: "products_category_store_fk",
      columns: [table.categoryId, table.storeId],
      foreignColumns: [categories.id, categories.storeId],
    }).onDelete("restrict"),
  ],
);

export const productSkus = pgTable(
  "product_skus",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    productId: uuid("product_id").notNull(),
    code: text("code").notNull(),
    priceMinor: integer("price_minor").notNull(),
    isDefault: boolean("is_default").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("product_skus_product_unique").on(table.productId),
    uniqueIndex("product_skus_store_code_unique").on(table.storeId, table.code),
    unique("product_skus_store_id_unique").on(table.storeId, table.id),
    check("product_skus_price_nonnegative", sql`${table.priceMinor} >= 0`),
    check("product_skus_single_default", sql`${table.isDefault}`),
    foreignKey({
      name: "product_skus_product_store_fk",
      columns: [table.productId, table.storeId],
      foreignColumns: [products.id, products.storeId],
    }).onDelete("cascade"),
  ],
);

export const inventory = pgTable(
  "inventory",
  {
    skuId: uuid("sku_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    onHand: integer("on_hand").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("inventory_on_hand_nonnegative", sql`${table.onHand} >= 0`),
    foreignKey({
      name: "inventory_sku_store_fk",
      columns: [table.skuId, table.storeId],
      foreignColumns: [productSkus.id, productSkus.storeId],
    }).onDelete("cascade"),
  ],
);

export const mediaAssets = pgTable(
  "media_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    ownerUserId: uuid("owner_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    kind: mediaKind("kind").notNull(),
    visibility: mediaVisibility("visibility").notNull().default("private"),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    originalName: text("original_name").notNull(),
    productId: uuid("product_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    unique("media_assets_store_id_unique").on(table.storeId, table.id),
    uniqueIndex("media_assets_product_unique").on(table.productId),
    index("media_assets_store_kind_created_idx").on(table.storeId, table.kind, table.createdAt),
    check("media_assets_byte_size_positive", sql`${table.byteSize} > 0`),
    foreignKey({
      name: "media_assets_product_store_fk",
      columns: [table.productId, table.storeId],
      foreignColumns: [products.id, products.storeId],
    }).onDelete("restrict"),
  ],
);

export const mediaBlobs = pgTable(
  "media_blobs",
  {
    mediaId: uuid("media_id")
      .primaryKey()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    storeId: uuid("store_id").notNull(),
    bytes: bytea("bytes").notNull(),
  },
  (table) => [
    foreignKey({
      name: "media_blobs_asset_store_fk",
      columns: [table.mediaId, table.storeId],
      foreignColumns: [mediaAssets.id, mediaAssets.storeId],
    }).onDelete("cascade"),
  ],
);

export const channelConnections = pgTable(
  "channel_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    provider: channelProvider("provider").notNull().default("telegram"),
    status: channelConnectionStatus("status").notNull().default("linking"),
    providerBotId: text("provider_bot_id"),
    botUsername: text("bot_username"),
    botTokenCiphertext: text("bot_token_ciphertext").notNull(),
    webhookSecretHash: text("webhook_secret_hash").notNull(),
    webhookSecretCiphertext: text("webhook_secret_ciphertext").notNull(),
    webhookUrl: text("webhook_url").notNull(),
    linkedByUserId: uuid("linked_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    linkedTelegramUserId: text("linked_telegram_user_id"),
    linkedTelegramChatId: text("linked_telegram_chat_id"),
    linkedTelegramUsername: text("linked_telegram_username"),
    providerVerifiedAt: timestamp("provider_verified_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("channel_connections_store_provider_unique").on(table.storeId, table.provider),
    uniqueIndex("channel_connections_provider_bot_unique").on(table.provider, table.providerBotId),
    unique("channel_connections_store_id_unique").on(table.storeId, table.id),
    index("channel_connections_store_idx").on(table.storeId, table.createdAt),
  ],
);

export const channelLinkAttempts = pgTable(
  "channel_link_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    secretHash: text("secret_hash").notNull(),
    secretCiphertext: text("secret_ciphertext"),
    state: channelLinkState("state").notNull().default("awaiting_telegram"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    candidateTelegramUserId: text("candidate_telegram_user_id"),
    candidateChatId: text("candidate_chat_id"),
    candidateUsername: text("candidate_username"),
    candidateDisplayName: text("candidate_display_name"),
    candidateRecordedAt: timestamp("candidate_recorded_at", { withTimezone: true }),
    confirmedByUserId: uuid("confirmed_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("channel_link_attempts_connection_secret_unique").on(
      table.connectionId,
      table.secretHash,
    ),
    unique("channel_link_attempts_connection_id_unique").on(table.connectionId, table.id),
    index("channel_link_attempts_connection_created_idx").on(table.connectionId, table.createdAt),
    foreignKey({
      name: "channel_link_attempts_connection_store_fk",
      columns: [table.connectionId, table.storeId],
      foreignColumns: [channelConnections.id, channelConnections.storeId],
    }).onDelete("cascade"),
  ],
);

export const channelBuyers = pgTable(
  "channel_buyers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    providerUserId: text("provider_user_id").notNull(),
    username: text("username"),
    displayName: text("display_name"),
    locale: storeLocale("locale").notNull().default("ar"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("channel_buyers_connection_provider_user_unique").on(
      table.connectionId,
      table.providerUserId,
    ),
    unique("channel_buyers_store_id_unique").on(table.storeId, table.id),
    index("channel_buyers_connection_idx").on(table.connectionId, table.lastSeenAt),
    foreignKey({
      name: "channel_buyers_connection_store_fk",
      columns: [table.connectionId, table.storeId],
      foreignColumns: [channelConnections.id, channelConnections.storeId],
    }).onDelete("cascade"),
  ],
);

export const channelBuyerSessions = pgTable(
  "channel_buyer_sessions",
  {
    buyerId: uuid("buyer_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    view: channelView("view").notNull().default("home"),
    locale: storeLocale("locale").notNull().default("ar"),
    categoryId: uuid("category_id"),
    searchQuery: text("search_query"),
    cursorStack: jsonb("cursor_stack").$type<string[]>().notNull().default([]),
    productId: uuid("product_id"),
    inputState: channelInputState("input_state").notNull().default("none"),
    pendingProductId: uuid("pending_product_id"),
    navigationRevision: integer("navigation_revision").notNull().default(0),
    activeMessageId: integer("active_message_id"),
    activeMessageKind: channelMessageKind("active_message_kind"),
    promptMessageId: integer("prompt_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("channel_buyer_sessions_revision_nonnegative", sql`${table.navigationRevision} >= 0`),
    foreignKey({
      name: "channel_buyer_sessions_buyer_store_fk",
      columns: [table.buyerId, table.storeId],
      foreignColumns: [channelBuyers.id, channelBuyers.storeId],
    }).onDelete("cascade"),
  ],
);

export const channelUpdates = pgTable(
  "channel_updates",
  {
    connectionId: uuid("connection_id").notNull(),
    updateId: bigint("update_id", { mode: "number" }).notNull(),
    storeId: uuid("store_id").notNull(),
    kind: channelUpdateKind("kind").notNull(),
    status: channelUpdateStatus("status").notNull().default("delivering"),
    notice: text("notice").notNull().default("none"),
    buyerId: uuid("buyer_id"),
    telegramChatId: text("telegram_chat_id").notNull(),
    callbackQueryId: text("callback_query_id"),
    attempts: integer("attempts").notNull().default(1),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    lastErrorCode: text("last_error_code"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.connectionId, table.updateId] }),
    check("channel_updates_attempts_positive", sql`${table.attempts} >= 1`),
    index("channel_updates_connection_status_idx").on(table.connectionId, table.status),
    foreignKey({
      name: "channel_updates_connection_store_fk",
      columns: [table.connectionId, table.storeId],
      foreignColumns: [channelConnections.id, channelConnections.storeId],
    }).onDelete("cascade"),
    foreignKey({
      name: "channel_updates_buyer_store_fk",
      columns: [table.buyerId, table.storeId],
      foreignColumns: [channelBuyers.id, channelBuyers.storeId],
    }).onDelete("cascade"),
  ],
);

export const channelInquiries = pgTable(
  "channel_inquiries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    buyerId: uuid("buyer_id").notNull(),
    sourceUpdateId: bigint("source_update_id", { mode: "number" }).notNull(),
    productId: uuid("product_id").notNull(),
    productName: text("product_name").notNull(),
    question: text("question").notNull(),
    buyerUsername: text("buyer_username"),
    status: channelInquiryStatus("status").notNull().default("pending"),
    providerMessageId: integer("provider_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("channel_inquiries_source_unique").on(table.connectionId, table.sourceUpdateId),
    index("channel_inquiries_connection_created_idx").on(table.connectionId, table.createdAt),
    foreignKey({
      name: "channel_inquiries_connection_store_fk",
      columns: [table.connectionId, table.storeId],
      foreignColumns: [channelConnections.id, channelConnections.storeId],
    }).onDelete("cascade"),
    foreignKey({
      name: "channel_inquiries_buyer_store_fk",
      columns: [table.buyerId, table.storeId],
      foreignColumns: [channelBuyers.id, channelBuyers.storeId],
    }).onDelete("cascade"),
  ],
);

export type User = typeof users.$inferSelect;
export type Store = typeof stores.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type StoreShippingZone = typeof storeShippingZones.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Product = typeof products.$inferSelect;
export type ProductSku = typeof productSkus.$inferSelect;
export type Inventory = typeof inventory.$inferSelect;
export type MediaAsset = typeof mediaAssets.$inferSelect;
export type ChannelConnection = typeof channelConnections.$inferSelect;
export type ChannelLinkAttempt = typeof channelLinkAttempts.$inferSelect;
export type ChannelBuyer = typeof channelBuyers.$inferSelect;
export type ChannelBuyerSession = typeof channelBuyerSessions.$inferSelect;
export type ChannelUpdate = typeof channelUpdates.$inferSelect;
export type ChannelInquiry = typeof channelInquiries.$inferSelect;
