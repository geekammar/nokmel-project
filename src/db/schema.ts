import { sql } from "drizzle-orm";
import {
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
