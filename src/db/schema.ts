import { type ProductNameSnapshot } from "@/shared/product-name-snapshot";
import { sql } from "drizzle-orm";
import { pin as stagingCodPin } from "@/shared/staging-cod-attestation";
import type {
  ContextRef, ContextSnapshot, ConversationStatus, DeliveryFailure, DeliveryStatus, SenderRole,
} from "@/modules/conversations";
import type { StorefrontLabelOverridesByLocale } from "@/shared/storefront-labels";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const userStatus = pgEnum("user_status", ["active", "disabled"]);
export const storeStatus = pgEnum("store_status", ["draft", "active", "suspended"]);
export const membershipRole = pgEnum("membership_role", ["owner", "member", "viewer"]);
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
export const channelView = pgEnum("channel_view", [
  "categories",
  "languages",
  "home",
  "results",
  "product",
  "quantity",
  "cart",
  "checkout",
  "orders",
]);
export const channelInputState = pgEnum("channel_input_state", [
  "none",
  "search",
  "ask_seller",
  "checkout",
]);
export const channelMessageKind = pgEnum("channel_message_kind", ["text", "photo", "widget", "rich"]);
export const telegramStorefrontMode = pgEnum("telegram_storefront_mode", ["classic", "smart"]);
export const channelInquiryStatus = pgEnum("channel_inquiry_status", [
  "pending",
  "sent",
  "unknown",
  "failed",
]);
export const checkoutCartStatus = pgEnum("checkout_cart_status", ["open", "converted"]);
export const checkoutFulfillmentMethod = pgEnum("checkout_fulfillment_method", [
  "delivery",
  "pickup",
]);
export const checkoutRequirement = pgEnum("checkout_requirement", [
  "required",
  "optional",
  "hidden",
]);
export const checkoutQuoteStatus = pgEnum("checkout_quote_status", [
  "pending",
  "confirmed",
  "superseded",
]);
export const checkoutPaymentMethod = pgEnum("checkout_payment_method", [
  "cod",
  "manual_wallet",
]);
export const checkoutPaymentStatus = pgEnum("checkout_payment_status", [
  "cod_pending",
  "cod_collected",
  "cod_cancelled",
  "wallet_awaiting_proof",
  "wallet_under_review",
  "wallet_verified",
  "wallet_rejected",
  "wallet_expired",
  "wallet_cancelled",
  "wallet_refund_due",
]);
export const checkoutFulfillmentStatus = pgEnum("checkout_fulfillment_status", [
  "pending",
  "accepted",
  "preparing",
  "ready_for_pickup",
  "shipped",
  "delivered",
  "collected",
  "delivery_failed",
  "cancelled",
  "returned",
]);
export const checkoutStep = pgEnum("checkout_step", [
  "name",
  "phone",
  "address",
  "zone",
  "payment",
  "review",
]);
export const orderCommand = pgEnum("order_command", [
  "accept",
  "prepare",
  "ready_for_pickup",
  "ship",
  "deliver",
  "collect",
  "cancel",
  "correct_address",
  "fail_delivery",
  "cod_follow_up",
  "return_stock",
]);
export const orderOperationSource = pgEnum("order_operation_source", [
  "merchant_dashboard",
  "merchant_tool",
]);
export const inventoryReservationStatus = pgEnum("inventory_reservation_status", [
  "active",
  "consumed",
  "released",
]);
export const notificationIntentKind = pgEnum("notification_intent_kind", [
  "order_receipt",
  "wallet_instructions",
  "digital_delivery",
]);
export const manualPaymentAttemptState = pgEnum("manual_payment_attempt_state", [
  "sender_phone",
  "proof",
  "submitted",
]);
export const manualPaymentEvidenceKind = pgEnum("manual_payment_evidence_kind", [
  "reference",
  "screenshot",
]);
export const manualPaymentReviewDecision = pgEnum("manual_payment_review_decision", [
  "verified",
  "rejected",
]);
export const manualPaymentEventSource = pgEnum("manual_payment_event_source", [
  "buyer",
  "merchant_dashboard",
  "merchant_tool",
  "system",
]);
export const manualPaymentEventAction = pgEnum("manual_payment_event_action", [
  "submitted",
  "verified",
  "rejected",
  "expired",
  "late_submitted",
  "late_verified",
  "late_rejected",
]);
export const notificationIntentStatus = pgEnum("notification_intent_status", [
  "pending",
  "sent",
  "unknown",
  "failed",
]);
export const notificationBotStatus = pgEnum("notification_bot_status", [
  "linking",
  "active",
  "revoked",
]);
export const notificationBotAttemptState = pgEnum("notification_bot_attempt_state", [
  "awaiting_telegram",
  "candidate_recorded",
  "confirmed",
  "expired",
  "ambiguous",
  "superseded",
]);
export const notificationTargetKind = pgEnum("notification_target_kind", [
  "merchant",
]);
export const notificationEventStatus = pgEnum("notification_event_status", [
  "pending",
  "processing",
  "sent",
  "unknown",
  "failed",
  "superseded",
  "abandoned",
]);
export const notificationAttemptOutcome = pgEnum("notification_attempt_outcome", [
  "sent",
  "retry",
  "unknown",
  "terminal",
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
    orderIntakeEnabled: boolean("order_intake_enabled").notNull().default(true),
    orderIntakeRevision: integer("order_intake_revision").notNull().default(0),
    nameAr: text("name_ar").notNull().default(""),
    nameEn: text("name_en").notNull().default(""),
    greetingAr: text("greeting_ar").notNull().default(""),
    greetingEn: text("greeting_en").notNull().default(""),
    supportPhone: text("support_phone").notNull().default(""),
    inquiryRecipient: text("inquiry_recipient").$type<"storefront" | "notification">().notNull().default("storefront"),
    storefrontOrder: text("storefront_order").array().notNull().default(sql`ARRAY[]::text[]`),
    categoryLayout: text("category_layout").$type<"grouped" | "expanded">().notNull().default("grouped"),
    telegramDefaultZoneId: uuid("telegram_default_zone_id"),
    telegramStorefrontMode: telegramStorefrontMode("telegram_storefront_mode").notNull().default("classic"),
    fulfillmentMethod: checkoutFulfillmentMethod("fulfillment_method").notNull().default("delivery"),
    pickupInstructionsAr: text("pickup_instructions_ar").notNull().default(""),
    pickupInstructionsEn: text("pickup_instructions_en").notNull().default(""),
    pickupCustomerNameRequirement: checkoutRequirement("pickup_customer_name_requirement")
      .notNull()
      .default("required"),
    pickupCustomerPhoneRequirement: checkoutRequirement("pickup_customer_phone_requirement")
      .notNull()
      .default("required"),
    deliveryCustomerNameRequirement: checkoutRequirement("delivery_customer_name_requirement")
      .notNull()
      .default("required"),
    otherAreaShippingFeeMinor: integer("other_area_shipping_fee_minor"),
    quantitySelectionEnabled: boolean("quantity_selection_enabled").notNull().default(true),
    inventoryTrackingEnabled: boolean("inventory_tracking_enabled").notNull().default(true),
    inventoryTrackingReviewedAt: timestamp("inventory_tracking_reviewed_at", { withTimezone: true }),
    cashOnDeliveryEnabled: boolean("cash_on_delivery_enabled").notNull().default(true),
    hiddenStorefrontEntries: text("hidden_storefront_entries").array().notNull().default(sql`ARRAY[]::text[]`),
    automaticDeliveryDefault: boolean("automatic_delivery_default").notNull().default(false),
    storefrontLabelOverrides: jsonb("storefront_label_overrides")
      .$type<StorefrontLabelOverridesByLocale>().notNull().default({}),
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
    index("stores_discovery_name_prefix_idx").on(sql`lower(${table.name}) text_pattern_ops`),
    check("stores_settings_revision_nonnegative", sql`${table.settingsRevision} >= 0`),
    check("stores_order_intake_revision_nonnegative", sql`${table.orderIntakeRevision} >= 0`),
    check("stores_other_area_fee_nonnegative", sql`
      ${table.otherAreaShippingFeeMinor} is null or ${table.otherAreaShippingFeeMinor} >= 0
    `),
    check("stores_storefront_label_overrides_shape", sql`
      jsonb_typeof(${table.storefrontLabelOverrides}) = 'object'
      and coalesce(jsonb_typeof(${table.storefrontLabelOverrides}->'ar'), 'object') = 'object'
      and coalesce(jsonb_typeof(${table.storefrontLabelOverrides}->'en'), 'object') = 'object'
    `),
    check("stores_storefront_label_overrides_locales", sql`
      ${table.storefrontLabelOverrides} - 'ar' - 'en' = '{}'::jsonb
    `),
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

export const invitationRecipientProofs = pgTable(
  "invitation_recipient_proofs",
  {
    invitationId: uuid("invitation_id").primaryKey()
      .references(() => invitations.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    failedAttempts: integer("failed_attempts").notNull().default(0),
  },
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
    mfaGeneration: uuid("mfa_generation"),
    mfaVerifiedAt: timestamp("mfa_verified_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("sessions_token_hash_unique").on(table.tokenHash),
    index("sessions_user_idx").on(table.userId),
    check("sessions_mfa_evidence_pair", sql`(${table.mfaGeneration} is null) = (${table.mfaVerifiedAt} is null)`),
  ],
);

export const founderMfaFactors = pgTable("founder_mfa_factors", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  generation: uuid("generation").notNull(),
  encryptedSeed: text("encrypted_seed").notNull(),
  lastAcceptedStep: bigint("last_accepted_step", { mode: "number" }),
}, (table) => [
  check("founder_mfa_nonnegative_step", sql`${table.lastAcceptedStep} >= 0`),
]);

export const founderMfaChallenges = pgTable("founder_mfa_challenges", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  purpose: text("purpose", { enum: ["login", "enrollment", "activation", "initial_enrollment"] }).notNull(),
  generation: uuid("generation"),
  encryptedSeed: text("encrypted_seed"),
  preauthHash: text("preauth_hash").notNull(),
  passwordBinding: text("password_binding").notNull(),
  returnPath: text("return_path").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [
  index("founder_mfa_challenges_user_idx").on(table.userId),
  check("founder_mfa_challenge_purpose", sql`
    (${table.purpose} = 'login' and ${table.encryptedSeed} is null)
    or (${table.purpose} = 'enrollment' and ${table.generation} is not null and ${table.encryptedSeed} is null)
    or (${table.purpose} = 'activation' and ${table.generation} is null and ${table.encryptedSeed} is null and ${table.preauthHash} = '')
    or (${table.purpose} = 'initial_enrollment' and ${table.generation} is not null and ${table.encryptedSeed} is not null)
  `),
]);

export const founderRecoveryCodes = pgTable("founder_recovery_codes", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  generation: uuid("generation").notNull(),
  digest: text("digest").notNull(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.generation, table.digest] }),
]);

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

export const administrativeAuditAction = pgEnum("administrative_audit_action", [
  "founder.mfa.enroll",
  "founder.mfa.verify",
  "founder.mfa.recover",
  "founder.sessions.revoke",
  "merchant.account.disable",
  "invitation.issue",
  "invitation.reissue",
  "invitation.revoke",
  "invitation.prepare_recipient",
  "invitation.verify_recipient",
  "invitation.accept",
  "store.create",
  "store.activate",
  "store.orders.pause",
  "store.orders.resume",
  "discovery.link",
  "discovery.unlink",
  "discovery.archive",
  "discovery.restore",
  "discovery.commercial.offer",
  "discovery.commercial.response",
  "discovery.commercial.payment",
  "discovery.commercial.renewal",
  "discovery.commercial.correct",
  "store.managed_bots.approve",
  "store.managed_bots.revoke",
  "store.managed_bots.restore",
]);
export const administrativeAuditOutcome = pgEnum("administrative_audit_outcome", ["succeeded"]);
export const administrativeAuditReason = pgEnum("administrative_audit_reason", [
  "routine",
  "operator_request",
  "security",
  "recovery",
]);

export const administrativeAuditEvents = pgTable(
  "administrative_audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorUserId: uuid("actor_user_id").notNull(),
    action: administrativeAuditAction("action").notNull(),
    targetId: uuid("target_id").notNull(),
    storeId: uuid("store_id"),
    outcome: administrativeAuditOutcome("outcome").notNull(),
    reason: administrativeAuditReason("reason").notNull(),
    correlationId: uuid("correlation_id"),
    operationId: uuid("operation_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    invitationRole: membershipRole("invitation_role"),
    previousInvitationId: uuid("previous_invitation_id"),
    discoveryStoreId: uuid("discovery_store_id"),
    discoveryEvidenceId: uuid("discovery_evidence_id"),
  },
  (table) => [
    uniqueIndex("administrative_audit_operation_unique").on(table.actorUserId, table.action, table.operationId),
    index("administrative_audit_scope_page_idx").on(
      sql`coalesce(${table.storeId}, ${table.discoveryStoreId})`, table.occurredAt, table.id,
    ),
    check("administrative_audit_discovery_scope", sql`
      (${table.discoveryStoreId} is not null) = (${table.action}::text in ('discovery.link', 'discovery.unlink'))
      and (${table.discoveryEvidenceId} is not null) = (${table.action}::text like 'discovery.commercial.%')
      and (${table.action}::text not like 'discovery.%' or ${table.operationId} is not null)
    `),
    check("administrative_audit_scope", sql`
      case
        when ${table.action}::text like 'invitation.%' then ${table.storeId} is not null
        when ${table.action}::text like 'store.%' then ${table.storeId} is not null and ${table.storeId} = ${table.targetId}
        else ${table.storeId} is null
      end
    `),
    check("administrative_audit_invitation_changes", sql`
      (${table.invitationRole} is not null) = (${table.action} in ('invitation.issue', 'invitation.reissue'))
      and (${table.previousInvitationId} is not null) = (${table.action} = 'invitation.reissue')
      and ${table.previousInvitationId} is distinct from ${table.targetId}
    `),
    check("administrative_audit_operation_required", sql`
      ${table.operationId} is not null
      or (${table.action}::text not like 'store.%' and ${table.action} not in ('invitation.issue', 'invitation.reissue'))
    `),
  ],
);

export const discoverySegment = pgEnum("discovery_segment", ["S1", "S2", "S3", "S4"]);
export const discoveryChannel = pgEnum("discovery_channel", [
  "telegram", "whatsapp", "instagram", "facebook", "marketplace", "web_store", "in_person", "other",
]);
export const discoveryComplexity = pgEnum("discovery_complexity", ["none", "simple", "complex"]);
export const discoveryDevice = pgEnum("discovery_device", ["phone", "desktop", "mixed", "other"]);
export const discoveryResearchState = pgEnum("discovery_research_state", ["prospect", "interviewed"]);
export const discoveryPilotState = pgEnum("discovery_pilot_state", ["proposed", "participating", "completed", "stopped"]);
export const discoveryPilotType = pgEnum("discovery_pilot_type", ["free", "paid", "other"]);

export const discoveryProfiles = pgTable("discovery_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  storeId: uuid("store_id").references(() => stores.id, { onDelete: "restrict" }),
  displayName: varchar("display_name", { length: 160 }).notNull(),
  businessName: varchar("business_name", { length: 160 }),
  market: varchar("market", { length: 80 }),
  country: varchar("country", { length: 2 }),
  category: varchar("category", { length: 100 }),
  segment: discoverySegment("segment"),
  primaryChannel: discoveryChannel("primary_channel"),
  otherChannels: discoveryChannel("other_channels").array(),
  weeklyOrdersMin: integer("weekly_orders_min"),
  weeklyOrdersMax: integer("weekly_orders_max"),
  catalogSizeMin: integer("catalog_size_min"),
  catalogSizeMax: integer("catalog_size_max"),
  variantComplexity: discoveryComplexity("variant_complexity"),
  tools: varchar("tools", { length: 500 }),
  teamSize: integer("team_size"),
  deviceContext: discoveryDevice("device_context"),
  paymentWorkflow: varchar("payment_workflow", { length: 500 }),
  shippingWorkflow: varchar("shipping_workflow", { length: 500 }),
  recruitmentSource: varchar("recruitment_source", { length: 160 }),
  primaryProblem: varchar("primary_problem", { length: 1000 }),
  reasonForInterest: varchar("reason_for_interest", { length: 1000 }),
  evidenceContext: varchar("evidence_context", { length: 1000 }),
  researchState: discoveryResearchState("research_state").notNull().default("prospect"),
  interviewDate: date("interview_date"),
  pilotState: discoveryPilotState("pilot_state"),
  pilotType: discoveryPilotType("pilot_type"),
  pilotStartDate: date("pilot_start_date"),
  pilotEndDate: date("pilot_end_date"),
  pilotReviewDate: date("pilot_review_date"),
  followUpDate: date("follow_up_date"),
  nextAction: varchar("next_action", { length: 500 }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  archivedBy: uuid("archived_by").references(() => users.id, { onDelete: "restrict" }),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  updatedBy: uuid("updated_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  revision: integer("revision").notNull().default(0),
}, (table) => [
  unique("discovery_profiles_store_unique").on(table.storeId),
  index("discovery_profiles_created_idx").on(table.createdAt, table.id),
  index("discovery_profiles_active_created_idx").on(table.createdAt, table.id).where(sql`${table.archivedAt} is null`),
  index("discovery_profiles_name_prefix_idx").on(sql`lower(${table.displayName}) text_pattern_ops`),
  index("discovery_profiles_business_prefix_idx").on(sql`lower(${table.businessName}) text_pattern_ops`),
  index("discovery_profiles_follow_up_idx").on(table.followUpDate, table.id).where(sql`${table.followUpDate} is not null`),
  index("discovery_profiles_pilot_review_idx").on(table.pilotReviewDate, table.id)
    .where(sql`${table.archivedAt} is null and ${table.pilotState} = 'participating'`),
  check("discovery_profiles_name_country", sql`btrim(${table.displayName}) <> ''
    and (${table.businessName} is null or btrim(${table.businessName}) <> '')
    and (${table.country} is null or ${table.country} ~ '^[A-Z]{2}$')`),
  check("discovery_profiles_counts", sql`${table.weeklyOrdersMin} >= 0 and ${table.weeklyOrdersMax} >= 0
    and ${table.catalogSizeMin} >= 0 and ${table.catalogSizeMax} >= 0 and ${table.teamSize} >= 0
    and ${table.weeklyOrdersMin} <= ${table.weeklyOrdersMax} and ${table.catalogSizeMin} <= ${table.catalogSizeMax}`),
  check("discovery_profiles_channels", sql`cardinality(${table.otherChannels}) <= 7
    and array_position(${table.otherChannels}, null) is null
    and (${table.primaryChannel} is null or not (${table.primaryChannel} = any(${table.otherChannels})))`),
  check("discovery_profiles_archive", sql`(${table.archivedAt} is null) = (${table.archivedBy} is null)`),
  check("discovery_profiles_research", sql`(${table.researchState} = 'interviewed') = (${table.interviewDate} is not null)
    and (${table.interviewDate} is null or isfinite(${table.interviewDate}))`),
  check("discovery_profiles_pilot", sql`(${table.pilotState} is not null or
    (${table.pilotType} is null and ${table.pilotStartDate} is null and ${table.pilotEndDate} is null and ${table.pilotReviewDate} is null))
    and (${table.pilotEndDate} is null or ${table.pilotState} in ('completed', 'stopped'))
    and ${table.pilotStartDate} <= ${table.pilotEndDate}`),
  check("discovery_profiles_revision", sql`${table.revision} >= 0`),
]);

export const discoveryNoteKind = pgEnum("discovery_note_kind", [
  "interview", "friction", "feature_request", "support", "positive_value", "stop_reason", "general",
  "follow_up", "journey", "pilot_history",
]);
export const discoveryEvidenceSource = pgEnum("discovery_evidence_source", [
  "founder_observed", "merchant_reported", "manual_record",
]);
export const discoveryJourneyKey = pgEnum("discovery_journey_key", [
  "first_real_order", "first_completed_real_sale", "independent_merchant_use",
]);
export const discoveryMerchantActivity = pgEnum("discovery_merchant_activity", [
  "order_entry", "order_management", "payment_handling", "fulfillment",
]);

export const discoveryNotes = pgTable("discovery_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id").notNull().references(() => discoveryProfiles.id, { onDelete: "restrict" }),
  storeId: uuid("store_id").references(() => stores.id, { onDelete: "restrict" }),
  kind: discoveryNoteKind("kind").notNull(),
  body: varchar("body", { length: 2000 }).notNull(),
  source: discoveryEvidenceSource("source").notNull(),
  reference: varchar("reference", { length: 240 }),
  hypotheses: varchar("hypotheses", { length: 3 }).array(),
  durationMinutes: integer("duration_minutes"),
  taskContext: varchar("task_context", { length: 500 }),
  independentlyCompleted: boolean("independently_completed"),
  journeyKey: discoveryJourneyKey("journey_key"),
  realCommerce: boolean("real_commerce"),
  merchantActivity: discoveryMerchantActivity("merchant_activity"),
  pilotState: discoveryPilotState("pilot_state"),
  pilotType: discoveryPilotType("pilot_type"),
  pilotStartDate: date("pilot_start_date"),
  pilotEndDate: date("pilot_end_date"),
  pilotReviewDate: date("pilot_review_date"),
  occurredAt: timestamp("occurred_at", { withTimezone: true, mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  supersedesId: uuid("supersedes_id"),
  retractionReason: varchar("retraction_reason", { length: 500 }),
}, (table) => [
  foreignKey({ columns: [table.supersedesId], foreignColumns: [table.id], name: "discovery_notes_supersedes_fk" }).onDelete("restrict"),
  unique("discovery_notes_supersedes_unique").on(table.supersedesId),
  check("discovery_notes_retraction", sql`${table.retractionReason} is null or
    (${table.supersedesId} is not null and ${table.retractionReason} ~ '[^[:space:]]')`),
  index("discovery_notes_timeline_idx").on(table.profileId, table.occurredAt, table.id),
  index("discovery_notes_journey_idx").on(table.profileId, table.storeId, table.journeyKey, table.occurredAt, table.id)
    .where(sql`${table.journeyKey} is not null`),
  check("discovery_notes_body", sql`btrim(${table.body}) <> ''`),
  check("discovery_notes_duration", sql`${table.durationMinutes} is null or
    (${table.kind} in ('support', 'interview') and ${table.durationMinutes} between 0 and 1440)`),
  check("discovery_notes_task", sql`${table.independentlyCompleted} is null or
    (${table.taskContext} is not null and btrim(${table.taskContext}) <> '') or ${table.merchantActivity} is not null`),
  check("discovery_notes_journey", sql`
    case when ${table.kind} = 'journey' then
      ${table.journeyKey} is not null and ${table.storeId} is not null and ${table.realCommerce} is true
      and isfinite(${table.occurredAt}) and isfinite(${table.createdAt}) and ${table.occurredAt} <= ${table.createdAt}
      and case when ${table.journeyKey} = 'independent_merchant_use' then
        ${table.merchantActivity} is not null and ${table.independentlyCompleted} is true
      else ${table.merchantActivity} is null and ${table.independentlyCompleted} is null end
    else ${table.journeyKey} is null and ${table.realCommerce} is null and ${table.merchantActivity} is null end`),
  check("discovery_notes_hypotheses", sql`cardinality(${table.hypotheses}) <= 12 and ${table.hypotheses} <@
    array['H1','H2','H3','H4','H5','H6','H7','H8','H9','H10','H11','H12']::varchar[]`),
  check("discovery_notes_pilot_history", sql`(${table.kind} = 'pilot_history') = (${table.pilotState} is not null)
    and (${table.pilotState} is not null or (${table.pilotType} is null and ${table.pilotStartDate} is null
      and ${table.pilotEndDate} is null and ${table.pilotReviewDate} is null))
    and (${table.pilotEndDate} is null or ${table.pilotState} in ('completed', 'stopped'))
    and ${table.pilotStartDate} <= ${table.pilotEndDate}
    and (${table.kind} <> 'pilot_history' or ${table.supersedesId} is null)`),
]);

export const discoveryMetric = pgEnum("discovery_metric", [
  "order_entry_duration", "order_admin_duration", "lost_orders", "operational_errors", "tool_count", "manual_steps", "perceived_value",
]);
export const discoveryPhase = pgEnum("discovery_phase", ["before", "during", "after"]);
export const discoveryMetricUnit = pgEnum("discovery_metric_unit", ["seconds", "count"]);

export const valueObservations = pgTable("value_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id").notNull().references(() => discoveryProfiles.id, { onDelete: "restrict" }),
  storeId: uuid("store_id").references(() => stores.id, { onDelete: "restrict" }),
  metric: discoveryMetric("metric").notNull(),
  phase: discoveryPhase("phase").notNull(),
  numericValue: numeric("numeric_value"),
  unit: discoveryMetricUnit("unit"),
  qualitativeText: varchar("qualitative_text", { length: 1000 }),
  periodStart: date("period_start"),
  periodEnd: date("period_end"),
  comparisonContext: varchar("comparison_context", { length: 500 }).notNull(),
  limitations: varchar("limitations", { length: 500 }),
  source: discoveryEvidenceSource("source").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true, mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  supersedesId: uuid("supersedes_id"),
  retractionReason: varchar("retraction_reason", { length: 500 }),
}, (table) => [
  foreignKey({ columns: [table.supersedesId], foreignColumns: [table.id], name: "value_observations_supersedes_fk" }).onDelete("restrict"),
  unique("value_observations_supersedes_unique").on(table.supersedesId),
  check("value_observations_retraction", sql`${table.retractionReason} is null or
    (${table.supersedesId} is not null and ${table.retractionReason} ~ '[^[:space:]]')`),
  index("value_observations_timeline_idx").on(table.profileId, table.metric, table.observedAt, table.id),
  check("value_observations_context", sql`btrim(${table.comparisonContext}) <> ''
    and (${table.periodStart} is null) = (${table.periodEnd} is null) and ${table.periodStart} <= ${table.periodEnd}`),
  check("value_observations_measurement", sql`
    case when ${table.metric} = 'perceived_value' then ${table.numericValue} is null and ${table.unit} is null
      and ${table.qualitativeText} is not null and btrim(${table.qualitativeText}) <> ''
    else ${table.qualitativeText} is null and ${table.numericValue} is not null and ${table.unit} is not null
      and ${table.numericValue} between 0 and 999999999
      and case when ${table.metric} in ('order_entry_duration', 'order_admin_duration')
        then ${table.unit} = 'seconds' and scale(${table.numericValue}) <= 3
        else ${table.unit} = 'count' and scale(${table.numericValue}) = 0 end
    end`),
]);

export const commercialEvidenceType = pgEnum("commercial_evidence_type", ["offer", "response", "payment", "renewal"]);
export const commercialCurrency = pgEnum("commercial_currency", ["EGP", "SAR"]);
export const commercialInterval = pgEnum("commercial_interval", ["one_time", "monthly", "annual"]);
export const commercialResponse = pgEnum("commercial_response", ["interested", "accepted", "declined", "considering", "no_response"]);

export const commercialEvidence = pgTable("commercial_evidence", {
  id: uuid("id").primaryKey().defaultRandom(),
  profileId: uuid("profile_id").notNull().references(() => discoveryProfiles.id, { onDelete: "restrict" }),
  storeId: uuid("store_id").references(() => stores.id, { onDelete: "restrict" }),
  recordType: commercialEvidenceType("record_type").notNull(),
  offerId: uuid("offer_id"),
  amountMinor: integer("amount_minor"),
  currency: commercialCurrency("currency"),
  billingInterval: commercialInterval("billing_interval"),
  offerTerms: varchar("offer_terms", { length: 1000 }),
  responseState: commercialResponse("response_state"),
  source: discoveryEvidenceSource("source").notNull(),
  reference: varchar("reference", { length: 240 }),
  notes: varchar("notes", { length: 1000 }),
  observedAt: timestamp("observed_at", { withTimezone: true, mode: "string" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  supersedesId: uuid("supersedes_id"),
  retractionReason: varchar("retraction_reason", { length: 500 }),
}, (table) => [
  foreignKey({ columns: [table.offerId], foreignColumns: [table.id], name: "commercial_evidence_offer_fk" }).onDelete("restrict"),
  foreignKey({ columns: [table.supersedesId], foreignColumns: [table.id], name: "commercial_evidence_supersedes_fk" }).onDelete("restrict"),
  unique("commercial_evidence_supersedes_unique").on(table.supersedesId),
  check("commercial_evidence_retraction", sql`${table.retractionReason} is null or
    (${table.supersedesId} is not null and ${table.retractionReason} ~ '[^[:space:]]')`),
  index("commercial_evidence_timeline_idx").on(table.profileId, table.observedAt, table.id),
  index("commercial_evidence_offer_idx").on(table.offerId),
  check("commercial_evidence_amount", sql`(${table.amountMinor} is null) = (${table.currency} is null)
    and ${table.amountMinor} > 0`),
  check("commercial_evidence_record", sql`
    (${table.recordType} = 'offer') = (${table.offerId} is null)
    and (${table.recordType} = 'offer') = (${table.offerTerms} is not null)
    and (${table.offerTerms} is null or btrim(${table.offerTerms}) <> '')
    and (${table.recordType} in ('offer', 'renewal')) = (${table.billingInterval} is not null)
    and (${table.recordType} <> 'renewal' or ${table.billingInterval} <> 'one_time')
    and (${table.recordType} = 'response') = (${table.responseState} is not null)
    and case ${table.recordType}
      when 'response' then ${table.amountMinor} is null
      when 'renewal' then true
      else ${table.amountMinor} is not null
    end`),
]);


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
    flatRate: boolean("flat_rate").notNull().default(false),
    destinations: text("destinations").array().notNull().default(sql`ARRAY[]::text[]`),
    enabled: boolean("enabled").notNull().default(true),
    revision: integer("revision").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("store_shipping_zones_store_id_unique").on(table.storeId, table.id),
    uniqueIndex("store_shipping_zones_flat_rate_unique").on(table.storeId).where(sql`${table.flatRate}`),
    index("store_shipping_zones_store_idx").on(table.storeId, table.createdAt, table.id),
    check("store_shipping_zones_fee_nonnegative", sql`${table.feeMinor} >= 0`),
    check("store_shipping_zones_revision_nonnegative", sql`${table.revision} >= 0`),
  ],
);

export const manualWalletSettings = pgTable(
  "manual_wallet_settings",
  {
    storeId: uuid("store_id")
      .primaryKey()
      .references(() => stores.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    recipientName: text("recipient_name").notNull().default(""),
    recipientPhone: text("recipient_phone").notNull().default(""),
    instructionsAr: text("instructions_ar").notNull().default(""),
    instructionsEn: text("instructions_en").notNull().default(""),
    expiryHours: integer("expiry_hours").notNull().default(24),
    revision: integer("revision").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("manual_wallet_settings_expiry_range", sql`${table.expiryHours} between 1 and 168`),
    check("manual_wallet_settings_revision_nonnegative", sql`${table.revision} >= 0`),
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
    // NULL preserves the original (created_at, id) display order until a merchant moves a category.
    displayPosition: integer("display_position"),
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
    nameAr: text("name_ar"),
    nameEn: text("name_en"),
    descriptionAr: text("description_ar").notNull().default(""),
    descriptionEn: text("description_en").notNull().default(""),
    // WP-B expansion: all four NULL means the legacy representation is authoritative.
    name: text("name"),
    description: text("description"),
    nameLocale: storeLocale("name_locale"),
    descriptionLocale: storeLocale("description_locale"),
    saleEnabled: boolean("sale_enabled").notNull().default(true),
    automaticDelivery: boolean("automatic_delivery").notNull().default(false),
    featuredOffer: boolean("featured_offer").notNull().default(false),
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
    check("products_has_readable_name", sql`${table.name} is not null or (${table.nameAr} is not null and ${table.nameEn} is not null)`),
    check("products_original_name_valid", sql`(
      (${table.name} is null and ${table.nameLocale} is null) or
      (${table.name} is not null and ${table.nameLocale} is not null and
       length(trim(${table.name})) > 0 and length(${table.name}) <= 80)
    )`),
    check("products_original_description_valid", sql`(
      (${table.description} is null and ${table.descriptionLocale} is null) or
      (${table.description} is not null and ${table.descriptionLocale} is not null and
       length(trim(${table.description})) > 0 and length(${table.description}) <= 1000)
    )`),
    check("products_revision_nonnegative", sql`${table.revision} >= 0`),
    foreignKey({
      name: "products_category_store_fk",
      columns: [table.categoryId, table.storeId],
      foreignColumns: [categories.id, categories.storeId],
    }).onDelete("restrict"),
  ],
);

// Private content: never join these fields into a customer/catalog projection.
export const productDeliveryContent = pgTable(
  "product_delivery_content",
  {
    productId: uuid("product_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    message: text("message").notNull(),
    url: text("url"),
    fileName: text("file_name"),
    fileBytes: bytea("file_bytes"),
    revision: integer("revision").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("product_delivery_content_store_idx").on(table.storeId),
    foreignKey({
      name: "product_delivery_content_product_store_fk",
      columns: [table.productId, table.storeId],
      foreignColumns: [products.id, products.storeId],
    }).onDelete("cascade"),
    check("product_delivery_content_message_valid", sql`length(trim(${table.message})) between 1 and 1000`),
    check("product_delivery_content_url_valid", sql`${table.url} is null or length(${table.url}) between 1 and 2048`),
    check("product_delivery_content_file_valid", sql`(
      (${table.fileName} is null and ${table.fileBytes} is null) or
      (${table.fileName} is not null and ${table.fileBytes} is not null and
       length(${table.fileName}) between 1 and 120 and octet_length(${table.fileBytes}) between 1 and 2097152)
    )`),
    check("product_delivery_content_revision_valid", sql`${table.revision} >= 1`),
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
    productPosition: integer("product_position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    unique("media_assets_store_id_unique").on(table.storeId, table.id),
    uniqueIndex("media_assets_product_position_unique").on(table.productId, table.productPosition),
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

export const managedBotAttempts = pgTable(
  "managed_bot_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    purpose: text("purpose").$type<"storefront" | "merchant">().notNull(),
    managerBotId: text("manager_bot_id").notNull(),
    suggestedUsername: text("suggested_username").notNull(),
    challengeHash: text("challenge_hash").notNull(),
    challengeCiphertext: text("challenge_ciphertext"),
    telegramUserId: text("telegram_user_id"),
    telegramUsername: text("telegram_username"),
    childBotId: text("child_bot_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    managerStartUpdateId: text("manager_start_update_id"),
    provisionedAt: timestamp("provisioned_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    check("managed_bot_attempts_purpose", sql`${table.purpose} in ('storefront', 'merchant')`),
    uniqueIndex("managed_bot_attempts_username_unique").on(table.suggestedUsername),
    uniqueIndex("managed_bot_attempts_challenge_unique").on(table.challengeHash),
    uniqueIndex("managed_bot_attempts_child_unique").on(table.childBotId),
    index("managed_bot_attempts_store_purpose_idx").on(table.storeId, table.purpose, table.createdAt),
  ],
);

export type ManagedBotAttempt = typeof managedBotAttempts.$inferSelect;

/** Founder-authorized store-scoped enrollment; current owner is revalidated on every use. */
export const managedBotEnrollments = pgTable("managed_bot_enrollments", {
  storeId: uuid("store_id").primaryKey().references(() => stores.id, { onDelete: "cascade" }),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  telegramUserId: text("telegram_user_id"),
  status: text("status").$type<"active" | "revoked">().notNull(),
  approvedBy: uuid("approved_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull(),
}, (table) => [
  check("managed_bot_enrollments_status", sql`${table.status} in ('active', 'revoked')`),
  check("managed_bot_enrollments_telegram_id", sql`${table.telegramUserId} is null or ${table.telegramUserId} collate pg_catalog."C" ~ '^[1-9][0-9]{0,19}$'`),
  check("managed_bot_enrollments_revoked_state", sql`(${table.status} = 'revoked') = (${table.revokedAt} is not null)`),
]);

export const providerBotClaims = pgTable(
  "provider_bot_claims",
  {
    provider: channelProvider("provider").notNull().default("telegram"),
    providerBotId: text("provider_bot_id").notNull(),
    storeId: uuid("store_id").notNull(),
    role: text("role").$type<"storefront" | "merchant">().notNull(),
    targetRowId: uuid("target_row_id").notNull(),
    claimNonce: uuid("claim_nonce").notNull(),
    webhookUrl: text("webhook_url").notNull(),
    webhookSecretHash: text("webhook_secret_hash").notNull(),
    allowWidgetQueries: boolean("allow_widget_queries"),
    configFingerprint: text("config_fingerprint"),
    generation: integer("generation").notNull().default(1),
    phase: text("phase")
      .$type<"reserved" | "mutating" | "completed" | "uncertain">()
      .notNull()
      .default("reserved"),
    unresolvedExternalEffect: boolean("unresolved_external_effect").notNull().default(false),
    leaseUntil: timestamp("lease_until", { withTimezone: true }).notNull(),
    lastErrorCode: text("last_error_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.provider, table.providerBotId] }),
    index("provider_bot_claims_store_role_idx").on(table.storeId, table.role),
    index("provider_bot_claims_target_row_idx").on(table.targetRowId),
    check("provider_bot_claims_role", sql`${table.role} in ('storefront', 'merchant')`),
    check(
      "provider_bot_claims_phase",
      sql`${table.phase} in ('reserved', 'mutating', 'completed', 'uncertain')`,
    ),
    check(
      "provider_bot_claims_config_consistency",
      sql`((${table.allowWidgetQueries} is null) = (${table.configFingerprint} is null)) and (${table.phase} = 'uncertain' or ${table.configFingerprint} is not null)`,
    ),
    check("provider_bot_claims_generation_positive", sql`${table.generation} > 0`),
    check("provider_bot_claims_bot_id_numeric", sql`${table.providerBotId} ~ '^[0-9]{1,20}$'`),
  ],
);

export type ProviderBotClaim = typeof providerBotClaims.$inferSelect;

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
    classicCommandsReady: boolean("classic_commands_ready").notNull().default(false),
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
    managedProvisioningId: uuid("managed_provisioning_id").references(() => managedBotAttempts.id),
    expectedTelegramUserId: text("expected_telegram_user_id"),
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
    providerBotId: text("provider_bot_id").notNull(),
    providerUserId: text("provider_user_id").notNull(),
    username: text("username"),
    displayName: text("display_name"),
    locale: storeLocale("locale").notNull().default("ar"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("channel_buyers_bot_user_unique").on(
      table.connectionId,
      table.providerBotId,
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
    languageReturnView: channelView("language_return_view"),
    locale: storeLocale("locale").notNull().default("ar"),
    categoryId: uuid("category_id"),
    searchQuery: text("search_query"),
    offersOnly: boolean("offers_only").notNull().default(false),
    cursorStack: jsonb("cursor_stack").$type<string[]>().notNull().default([]),
    productId: uuid("product_id"),
    inputState: channelInputState("input_state").notNull().default("none"),
    pendingProductId: uuid("pending_product_id"),
    simpleView: boolean("simple_view").notNull().default(false),
    navigationRevision: integer("navigation_revision").notNull().default(0),
    activeMessageId: integer("active_message_id"),
    activeMessageKind: channelMessageKind("active_message_kind"),
    viewDeliveryUntil: timestamp("view_delivery_until", { withTimezone: true }),
    promptMessageId: integer("prompt_message_id"),
    checkoutStep: checkoutStep("checkout_step"),
    checkoutQuoteId: uuid("checkout_quote_id"),
    checkoutZoneQuery: text("checkout_zone_query"),
    cartPage: integer("cart_page").notNull().default(0),
    cartEditor: jsonb("cart_editor").$type<{ skuId: string | null }>(),
    productPhotoIndex: integer("product_photo_index").notNull().default(0),
    checkoutInputUpdateId: bigint("checkout_input_update_id", { mode: "number" }),
    paymentOrderId: uuid("payment_order_id"),
    paymentStep: manualPaymentAttemptState("payment_step"),
    paymentInputUpdateId: bigint("payment_input_update_id", { mode: "number" }),
    lastOrderId: uuid("last_order_id"),
    ordersCursorStack: jsonb("orders_cursor_stack").$type<string[]>().notNull().default([]),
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
    providerBotId: text("provider_bot_id").notNull(),
    updateId: bigint("update_id", { mode: "number" }).notNull(),
    storeId: uuid("store_id").notNull(),
    kind: channelUpdateKind("kind").notNull(),
    status: channelUpdateStatus("status").notNull().default("delivering"),
    notice: text("notice").notNull().default("none"),
    viewRevision: integer("view_revision"),
    buyerId: uuid("buyer_id"),
    telegramChatId: text("telegram_chat_id").notNull(),
    callbackQueryId: text("callback_query_id"),
    paymentOrderId: uuid("payment_order_id"),
    paymentEvidenceId: uuid("payment_evidence_id"),
    paymentProofFileId: text("payment_proof_file_id"),
    attempts: integer("attempts").notNull().default(1),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    lastErrorCode: text("last_error_code"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.connectionId, table.providerBotId, table.updateId] }),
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
    uniqueIndex("channel_inquiries_buyer_source_unique").on(table.buyerId, table.sourceUpdateId),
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

export type CheckoutQuoteLineSnapshot = ProductNameSnapshot & {
  skuId: string;
  productId: string;
  skuCode: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
};

export const checkoutCarts = pgTable(
  "checkout_carts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    buyerId: uuid("buyer_id").notNull(),
    status: checkoutCartStatus("status").notNull().default("open"),
    revision: integer("revision").notNull().default(0),
    customerName: text("customer_name"),
    customerPhone: text("customer_phone"),
    addressText: text("address_text"),
    zoneId: uuid("zone_id"),
    customerNameSkipped: boolean("customer_name_skipped").notNull().default(false),
    customerPhoneSkipped: boolean("customer_phone_skipped").notNull().default(false),
    otherAreaSelected: boolean("other_area_selected").notNull().default(false),
    paymentMethod: checkoutPaymentMethod("payment_method"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    convertedAt: timestamp("converted_at", { withTimezone: true }),
  },
  (table) => [
    unique("checkout_carts_store_id_unique").on(table.storeId, table.id),
    uniqueIndex("checkout_carts_open_buyer_unique")
      .on(table.storeId, table.buyerId)
      .where(sql`${table.status} = 'open'`),
    index("checkout_carts_store_buyer_idx").on(table.storeId, table.buyerId, table.updatedAt),
    check("checkout_carts_revision_nonnegative", sql`${table.revision} >= 0`),
    check("checkout_carts_other_area_zone", sql`not (${table.otherAreaSelected} and ${table.zoneId} is not null)`),
    foreignKey({
      name: "checkout_carts_zone_store_fk",
      columns: [table.zoneId, table.storeId],
      foreignColumns: [storeShippingZones.id, storeShippingZones.storeId],
    }).onDelete("restrict"),
  ],
);

export const checkoutCartItems = pgTable(
  "checkout_cart_items",
  {
    cartId: uuid("cart_id").notNull(),
    storeId: uuid("store_id").notNull(),
    skuId: uuid("sku_id").notNull(),
    quantity: integer("quantity").notNull(),
    addedUnitPriceMinor: integer("added_unit_price_minor"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.cartId, table.skuId] }),
    check("checkout_cart_items_quantity_range", sql`${table.quantity} > 0 and ${table.quantity} <= 99`),
    foreignKey({
      name: "checkout_cart_items_cart_store_fk",
      columns: [table.cartId, table.storeId],
      foreignColumns: [checkoutCarts.id, checkoutCarts.storeId],
    }).onDelete("cascade"),
    foreignKey({
      name: "checkout_cart_items_sku_store_fk",
      columns: [table.skuId, table.storeId],
      foreignColumns: [productSkus.id, productSkus.storeId],
    }).onDelete("restrict"),
  ],
);

export const checkoutQuotes = pgTable(
  "checkout_quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    buyerId: uuid("buyer_id").notNull(),
    cartId: uuid("cart_id").notNull(),
    cartRevision: integer("cart_revision").notNull(),
    orderIntakeRevision: integer("order_intake_revision").notNull().default(0),
    version: integer("version").notNull(),
    status: checkoutQuoteStatus("status").notNull().default("pending"),
    checkoutKey: text("checkout_key").notNull(),
    fulfillmentMethod: checkoutFulfillmentMethod("fulfillment_method").notNull().default("delivery"),
    pickupInstructionsAr: text("pickup_instructions_ar").notNull().default(""),
    pickupInstructionsEn: text("pickup_instructions_en").notNull().default(""),
    customerName: text("customer_name"),
    customerPhone: text("customer_phone"),
    customerNameRequirement: checkoutRequirement("customer_name_requirement").notNull().default("required"),
    customerPhoneRequirement: checkoutRequirement("customer_phone_requirement").notNull().default("required"),
    addressText: text("address_text"),
    zoneId: uuid("zone_id"),
    zoneNameAr: text("zone_name_ar"),
    zoneNameEn: text("zone_name_en"),
    otherAreaSelected: boolean("other_area_selected").notNull().default(false),
    paymentMethod: checkoutPaymentMethod("payment_method").notNull().default("cod"),
    paymentRecipientName: text("payment_recipient_name"),
    paymentRecipientPhone: text("payment_recipient_phone"),
    paymentInstructionsAr: text("payment_instructions_ar"),
    paymentInstructionsEn: text("payment_instructions_en"),
    paymentExpiresAt: timestamp("payment_expires_at", { withTimezone: true }),
    shippingFeeMinor: integer("shipping_fee_minor").notNull(),
    subtotalMinor: integer("subtotal_minor").notNull(),
    totalMinor: integer("total_minor").notNull(),
    quantityLimit: integer("quantity_limit").notNull().default(99),
    inventoryTracking: boolean("inventory_tracking").notNull().default(true),
    currency: storeCurrency("currency").notNull().default("EGP"),
    lines: jsonb("lines").$type<CheckoutQuoteLineSnapshot[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    orderId: uuid("order_id"),
  },
  (table) => [
    unique("checkout_quotes_store_id_unique").on(table.storeId, table.id),
    unique("checkout_quotes_cart_version_unique").on(table.cartId, table.version),
    uniqueIndex("checkout_quotes_store_key_unique").on(table.storeId, table.checkoutKey),
    index("checkout_quotes_cart_status_idx").on(table.cartId, table.status),
    check("checkout_quotes_version_positive", sql`${table.version} > 0`),
    check("checkout_quotes_cart_revision_nonnegative", sql`${table.cartRevision} >= 0`),
    check("checkout_quotes_order_intake_revision_nonnegative", sql`${table.orderIntakeRevision} >= 0`),
    check("checkout_quotes_other_area_zone", sql`not (${table.otherAreaSelected} and ${table.zoneId} is not null)`),
    check("checkout_quotes_shipping_nonnegative", sql`${table.shippingFeeMinor} >= 0`),
    check("checkout_quotes_subtotal_nonnegative", sql`${table.subtotalMinor} >= 0`),
    check("checkout_quotes_total_nonnegative", sql`${table.totalMinor} >= 0`),
    check("checkout_quotes_quantity_limit_range", sql`${table.quantityLimit} > 0 and ${table.quantityLimit} <= 99`),
    foreignKey({
      name: "checkout_quotes_cart_store_fk",
      columns: [table.cartId, table.storeId],
      foreignColumns: [checkoutCarts.id, checkoutCarts.storeId],
    }).onDelete("cascade"),
    foreignKey({
      name: "checkout_quotes_zone_store_fk",
      columns: [table.zoneId, table.storeId],
      foreignColumns: [storeShippingZones.id, storeShippingZones.storeId],
    }).onDelete("restrict"),
  ],
);

export const orderNumberCounters = pgTable(
  "order_number_counters",
  {
    storeId: uuid("store_id")
      .primaryKey()
      .references(() => stores.id, { onDelete: "cascade" }),
    lastNumber: integer("last_number").notNull().default(1000),
  },
  (table) => [check("order_number_counters_positive", sql`${table.lastNumber} >= 1000`)],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    buyerId: uuid("buyer_id").notNull(),
    orderNumber: text("order_number").notNull(),
    paymentMethod: checkoutPaymentMethod("payment_method").notNull().default("cod"),
    paymentStatus: checkoutPaymentStatus("payment_status").notNull().default("cod_pending"),
    fulfillmentStatus: checkoutFulfillmentStatus("fulfillment_status").notNull().default("pending"),
    fulfillmentMethod: checkoutFulfillmentMethod("fulfillment_method").notNull().default("delivery"),
    pickupInstructionsAr: text("pickup_instructions_ar").notNull().default(""),
    pickupInstructionsEn: text("pickup_instructions_en").notNull().default(""),
    customerName: text("customer_name"),
    customerPhone: text("customer_phone"),
    addressText: text("address_text"),
    zoneId: uuid("zone_id"),
    zoneNameAr: text("zone_name_ar"),
    zoneNameEn: text("zone_name_en"),
    otherAreaSelected: boolean("other_area_selected").notNull().default(false),
    shippingFeeMinor: integer("shipping_fee_minor").notNull(),
    subtotalMinor: integer("subtotal_minor").notNull(),
    totalMinor: integer("total_minor").notNull(),
    currency: storeCurrency("currency").notNull().default("EGP"),
    quoteId: uuid("quote_id").notNull(),
    quoteVersion: integer("quote_version").notNull(),
    checkoutKey: text("checkout_key").notNull(),
    inventoryTracking: boolean("inventory_tracking").notNull().default(true),
    revision: integer("revision").notNull().default(0),
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    cancellationReason: text("cancellation_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    paymentRecipientName: text("payment_recipient_name"),
    paymentRecipientPhone: text("payment_recipient_phone"),
    paymentInstructionsAr: text("payment_instructions_ar"),
    paymentInstructionsEn: text("payment_instructions_en"),
    paymentExpiresAt: timestamp("payment_expires_at", { withTimezone: true }),
    shippedAt: timestamp("shipped_at", { withTimezone: true }),
    readyForPickupAt: timestamp("ready_for_pickup_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    collectedAt: timestamp("collected_at", { withTimezone: true }),
    deliveryFailedAt: timestamp("delivery_failed_at", { withTimezone: true }),
    deliveryFailureReason: text("delivery_failure_reason"),
    codFollowUpAt: timestamp("cod_follow_up_at", { withTimezone: true }),
    codFollowUpNote: text("cod_follow_up_note"),
    stockReturnedAt: timestamp("stock_returned_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("orders_store_id_unique").on(table.storeId, table.id),
    uniqueIndex("orders_store_number_unique").on(table.storeId, table.orderNumber),
    uniqueIndex("orders_buyer_checkout_key_unique").on(
      table.storeId,
      table.buyerId,
      table.checkoutKey,
    ),
    index("orders_buyer_created_idx").on(table.storeId, table.buyerId, table.createdAt, table.id),
    index("orders_store_created_idx").on(table.storeId, table.createdAt, table.id),
    index("orders_store_fulfillment_created_idx").on(
      table.storeId,
      table.fulfillmentStatus,
      table.createdAt,
      table.id,
    ),
    check("orders_shipping_nonnegative", sql`${table.shippingFeeMinor} >= 0`),
    check("orders_subtotal_nonnegative", sql`${table.subtotalMinor} >= 0`),
    check("orders_total_nonnegative", sql`${table.totalMinor} >= 0`),
    check("orders_quote_version_positive", sql`${table.quoteVersion} > 0`),
    check("orders_revision_nonnegative", sql`${table.revision} >= 0`),
    check("orders_other_area_zone", sql`not (${table.otherAreaSelected} and ${table.zoneId} is not null)`),
    foreignKey({
      name: "orders_store_id_stores_id_fk",
      columns: [table.storeId],
      foreignColumns: [stores.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "orders_quote_store_fk",
      columns: [table.quoteId, table.storeId],
      foreignColumns: [checkoutQuotes.id, checkoutQuotes.storeId],
    }).onDelete("restrict"),
    foreignKey({
      name: "orders_zone_store_fk",
      columns: [table.zoneId, table.storeId],
      foreignColumns: [storeShippingZones.id, storeShippingZones.storeId],
    }).onDelete("restrict"),
  ],
);

export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    actorUserId: uuid("actor_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    source: orderOperationSource("source").notNull(),
    command: orderCommand("command").notNull(),
    fromFulfillmentStatus: checkoutFulfillmentStatus("from_fulfillment_status").notNull(),
    toFulfillmentStatus: checkoutFulfillmentStatus("to_fulfillment_status").notNull(),
    fromPaymentStatus: checkoutPaymentStatus("from_payment_status").notNull(),
    toPaymentStatus: checkoutPaymentStatus("to_payment_status").notNull(),
    orderRevision: integer("order_revision").notNull(),
    note: text("note"),
    addressBefore: text("address_before"),
    addressAfter: text("address_after"),
    result: jsonb("result").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("order_events_order_revision_unique").on(table.orderId, table.orderRevision),
    index("order_events_store_order_created_idx").on(
      table.storeId,
      table.orderId,
      table.createdAt,
      table.id,
    ),
    check("order_events_revision_positive", sql`${table.orderRevision} > 0`),
    foreignKey({
      name: "order_events_order_store_fk",
      columns: [table.orderId, table.storeId],
      foreignColumns: [orders.id, orders.storeId],
    }).onDelete("cascade"),
  ],
);

export const orderLines = pgTable(
  "order_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    skuId: uuid("sku_id").notNull(),
    productId: uuid("product_id").notNull(),
    skuCode: text("sku_code").notNull(),
    name: text("name"),
    nameLocale: storeLocale("name_locale"),
    nameAr: text("name_ar"),
    nameEn: text("name_en"),
    unitPriceMinor: integer("unit_price_minor").notNull(),
    quantity: integer("quantity").notNull(),
    lineTotalMinor: integer("line_total_minor").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("order_lines_product_name_snapshot", sql`(
      ${table.name} is not null and ${table.nameLocale} is not null
      and ${table.nameAr} is null and ${table.nameEn} is null
    ) or (
      ${table.name} is null and ${table.nameLocale} is null
      and ${table.nameAr} is not null and ${table.nameEn} is not null
    )`),
    unique("order_lines_order_sku_unique").on(table.orderId, table.skuId),
    unique("order_lines_id_store_unique").on(table.id, table.storeId),
    check("order_lines_unit_price_nonnegative", sql`${table.unitPriceMinor} >= 0`),
    check("order_lines_quantity_positive", sql`${table.quantity} > 0`),
    check("order_lines_total_nonnegative", sql`${table.lineTotalMinor} >= 0`),
    foreignKey({
      name: "order_lines_order_store_fk",
      columns: [table.orderId, table.storeId],
      foreignColumns: [orders.id, orders.storeId],
    }).onDelete("cascade"),
    foreignKey({
      name: "order_lines_sku_store_fk",
      columns: [table.skuId, table.storeId],
      foreignColumns: [productSkus.id, productSkus.storeId],
    }).onDelete("restrict"),
    foreignKey({
      name: "order_lines_product_store_fk",
      columns: [table.productId, table.storeId],
      foreignColumns: [products.id, products.storeId],
    }).onDelete("restrict"),
  ],
);

// Immutable order-line content snapshot and one durable payment-release event.
export const orderDeliverySnapshots = pgTable(
  "order_delivery_snapshots",
  {
    orderLineId: uuid("order_line_id").primaryKey(),
    storeId: uuid("store_id").notNull(),
    message: text("message").notNull(),
    url: text("url"),
    fileName: text("file_name"),
    fileBytes: bytea("file_bytes"),
    releasedAt: timestamp("released_at", { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "order_delivery_snapshots_line_store_fk",
      columns: [table.orderLineId, table.storeId],
      foreignColumns: [orderLines.id, orderLines.storeId],
    }).onDelete("cascade"),
    check("order_delivery_snapshots_message_valid", sql`length(trim(${table.message})) between 1 and 1000`),
    check("order_delivery_snapshots_file_valid", sql`(
      (${table.fileName} is null and ${table.fileBytes} is null) or
      (${table.fileName} is not null and ${table.fileBytes} is not null and octet_length(${table.fileBytes}) between 1 and 2097152)
    )`),
  ],
);

export const inventoryReservations = pgTable(
  "inventory_reservations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    skuId: uuid("sku_id").notNull(),
    quantity: integer("quantity").notNull(),
    status: inventoryReservationStatus("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    terminalAt: timestamp("terminal_at", { withTimezone: true }),
  },
  (table) => [
    unique("inventory_reservations_order_sku_unique").on(table.orderId, table.skuId),
    index("inventory_reservations_store_sku_status_idx").on(
      table.storeId,
      table.skuId,
      table.status,
    ),
    check("inventory_reservations_quantity_positive", sql`${table.quantity} > 0`),
    foreignKey({
      name: "inventory_reservations_order_store_fk",
      columns: [table.orderId, table.storeId],
      foreignColumns: [orders.id, orders.storeId],
    }).onDelete("cascade"),
    foreignKey({
      name: "inventory_reservations_sku_store_fk",
      columns: [table.skuId, table.storeId],
      foreignColumns: [productSkus.id, productSkus.storeId],
    }).onDelete("restrict"),
  ],
);

export const notificationIntents = pgTable(
  "notification_intents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    buyerId: uuid("buyer_id").notNull(),
    orderId: uuid("order_id").notNull(),
    kind: notificationIntentKind("kind").notNull().default("order_receipt"),
    status: notificationIntentStatus("status").notNull().default("pending"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastErrorCode: text("last_error_code"),
    deliveryMessageId: integer("delivery_message_id"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    leaseToken: bigint("lease_token", { mode: "number" }).notNull().default(0),
    leaseOwner: text("lease_owner"),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("notification_intents_order_kind_delivery_unique").on(
      table.orderId, table.kind, sql`coalesce(${table.payload}->>'deliveryLineId', '')`,
    ),
    check("notification_intents_delivery_payload", sql`(
      (${table.kind}::text = 'digital_delivery'
        AND jsonb_typeof(${table.payload}) = 'object'
        AND coalesce(${table.payload}->>'deliveryLineId', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND ${table.payload} = jsonb_build_object('deliveryLineId', ${table.payload}->>'deliveryLineId'))
      OR (${table.kind}::text <> 'digital_delivery' AND NOT (${table.payload} ? 'deliveryLineId'))
    )`),
    index("notification_intents_status_created_idx").on(table.status, table.createdAt),
    index("notification_intents_dispatch_idx").on(
      table.status,
      table.nextAttemptAt,
      table.createdAt,
      table.id,
    ),
    check("notification_intents_attempts_nonnegative", sql`${table.attempts} >= 0`),
    check("notification_intents_lease_token_nonnegative", sql`${table.leaseToken} >= 0`),
    foreignKey({
      name: "notification_intents_order_store_fk",
      columns: [table.orderId, table.storeId],
      foreignColumns: [orders.id, orders.storeId],
    }).onDelete("cascade"),
  ],
);

export const notificationBots = pgTable(
  "notification_bots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    provider: channelProvider("provider").notNull().default("telegram"),
    status: notificationBotStatus("status").notNull().default("linking"),
    generation: integer("generation").notNull().default(1),
    providerBotId: text("provider_bot_id"),
    botUsername: text("bot_username"),
    botTokenCiphertext: text("bot_token_ciphertext").notNull(),
    webhookSecretHash: text("webhook_secret_hash").notNull(),
    webhookSecretCiphertext: text("webhook_secret_ciphertext").notNull(),
    webhookUrl: text("webhook_url").notNull(),
    linkedTelegramUserId: text("linked_telegram_user_id"),
    linkedTelegramChatId: text("linked_telegram_chat_id"),
    linkedTelegramUsername: text("linked_telegram_username"),
    providerVerifiedAt: timestamp("provider_verified_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    lastTestAt: timestamp("last_test_at", { withTimezone: true }),
    lastTestStatus: text("last_test_status"),
    lastTestErrorCode: text("last_test_error_code"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("notification_bots_store_provider_unique").on(table.storeId, table.provider),
    uniqueIndex("notification_bots_provider_bot_unique").on(table.provider, table.providerBotId),
    unique("notification_bots_store_id_unique").on(table.storeId, table.id),
    index("notification_bots_store_created_idx").on(table.storeId, table.createdAt),
    check("notification_bots_generation_positive", sql`${table.generation} > 0`),
  ],
);

export const notificationBotAttempts = pgTable(
  "notification_bot_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    botId: uuid("bot_id").notNull(),
    secretHash: text("secret_hash").notNull(),
    secretCiphertext: text("secret_ciphertext"),
    state: notificationBotAttemptState("state").notNull().default("awaiting_telegram"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    managedProvisioningId: uuid("managed_provisioning_id").references(() => managedBotAttempts.id),
    expectedTelegramUserId: text("expected_telegram_user_id"),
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
    uniqueIndex("notification_bot_attempts_bot_secret_unique").on(
      table.botId,
      table.secretHash,
    ),
    unique("notification_bot_attempts_bot_id_unique").on(table.botId, table.id),
    index("notification_bot_attempts_bot_created_idx").on(table.botId, table.createdAt),
    foreignKey({
      name: "notification_bot_attempts_bot_store_fk",
      columns: [table.botId, table.storeId],
      foreignColumns: [notificationBots.id, notificationBots.storeId],
    }).onDelete("cascade"),
  ],
);

export const notificationBotUpdates = pgTable(
  "notification_bot_updates",
  {
    botId: uuid("bot_id").notNull(),
    updateId: bigint("update_id", { mode: "number" }).notNull(),
    storeId: uuid("store_id").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.botId, table.updateId] }),
    foreignKey({
      name: "notification_bot_updates_bot_store_fk",
      columns: [table.botId, table.storeId],
      foreignColumns: [notificationBots.id, notificationBots.storeId],
    }).onDelete("cascade"),
  ],
);

export const notificationTargets = pgTable(
  "notification_targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id")
      .notNull()
      .references(() => stores.id, { onDelete: "cascade" }),
    kind: notificationTargetKind("kind").notNull(),
    provider: channelProvider("provider").notNull().default("telegram"),
    botId: uuid("bot_id").notNull(),
    generation: integer("generation").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("notification_targets_store_kind_unique").on(table.storeId, table.kind),
    unique("notification_targets_store_id_unique").on(table.storeId, table.id),
    index("notification_targets_active_idx").on(table.storeId, table.kind, table.active),
    check("notification_targets_generation_positive", sql`${table.generation} > 0`),
    foreignKey({
      name: "notification_targets_bot_store_fk",
      columns: [table.botId, table.storeId],
      foreignColumns: [notificationBots.id, notificationBots.storeId],
    }).onDelete("restrict"),
  ],
);

export const notificationEvents = pgTable(
  "notification_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    eventType: text("event_type").notNull(),
    eventVersion: integer("event_version").notNull().default(1),
    dedupeKey: text("dedupe_key").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    targetId: uuid("target_id").notNull(),
    targetGeneration: integer("target_generation").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: notificationEventStatus("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).defaultNow(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    leaseToken: bigint("lease_token", { mode: "number" }).notNull().default(0),
    leaseOwner: text("lease_owner"),
    lastErrorCode: text("last_error_code"),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    terminalAt: timestamp("terminal_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("notification_events_store_dedupe_unique").on(table.storeId, table.dedupeKey),
    unique("notification_events_store_id_unique").on(table.storeId, table.id),
    index("notification_events_dispatch_idx").on(
      table.status,
      table.nextAttemptAt,
      table.createdAt,
      table.id,
    ),
    index("notification_events_store_created_idx").on(
      table.storeId,
      table.createdAt,
      table.id,
    ),
    check("notification_events_version_positive", sql`${table.eventVersion} > 0`),
    check("notification_events_attempts_nonnegative", sql`${table.attempts} >= 0`),
    check("notification_events_lease_token_nonnegative", sql`${table.leaseToken} >= 0`),
    check("notification_events_target_generation_positive", sql`${table.targetGeneration} > 0`),
    foreignKey({
      name: "notification_events_target_store_fk",
      columns: [table.targetId, table.storeId],
      foreignColumns: [notificationTargets.id, notificationTargets.storeId],
    }).onDelete("restrict"),
  ],
);

export const notificationDeliveryAttempts = pgTable(
  "notification_delivery_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    eventId: uuid("event_id").notNull(),
    attempt: integer("attempt").notNull(),
    outcome: notificationAttemptOutcome("outcome").notNull(),
    errorCode: text("error_code"),
    providerMessageId: integer("provider_message_id"),
    retryAfterAt: timestamp("retry_after_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("notification_delivery_attempts_event_idx").on(
      table.storeId,
      table.eventId,
      table.attempt,
    ),
    check("notification_delivery_attempts_attempt_positive", sql`${table.attempt} > 0`),
    foreignKey({
      name: "notification_delivery_attempts_event_store_fk",
      columns: [table.eventId, table.storeId],
      foreignColumns: [notificationEvents.id, notificationEvents.storeId],
    }).onDelete("cascade"),
  ],
);

export const schedulerLeases = pgTable(
  "scheduler_leases",
  {
    key: text("key").primaryKey(),
    owner: text("owner").notNull(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }).notNull(),
    generation: bigint("generation", { mode: "number" }).notNull().default(0),
    lastStartedAt: timestamp("last_started_at", { withTimezone: true }).notNull(),
    lastFinishedAt: timestamp("last_finished_at", { withTimezone: true }),
    lastResult: jsonb("last_result").$type<Record<string, unknown>>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (table) => [check("scheduler_leases_generation_nonnegative", sql`${table.generation} >= 0`)],
);

export const manualPaymentAttempts = pgTable(
  "manual_payment_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    buyerId: uuid("buyer_id").notNull(),
    state: manualPaymentAttemptState("state").notNull().default("sender_phone"),
    senderPhone: text("sender_phone"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("manual_payment_attempts_store_id_unique").on(table.storeId, table.id),
    uniqueIndex("manual_payment_attempts_open_order_unique")
      .on(table.storeId, table.orderId)
      .where(sql`${table.submittedAt} is null`),
    index("manual_payment_attempts_order_created_idx").on(
      table.storeId,
      table.orderId,
      table.createdAt,
      table.id,
    ),
    foreignKey({
      name: "manual_payment_attempts_order_store_fk",
      columns: [table.orderId, table.storeId],
      foreignColumns: [orders.id, orders.storeId],
    }).onDelete("cascade"),
  ],
);

export const manualPaymentEvidence = pgTable(
  "manual_payment_evidence",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    buyerId: uuid("buyer_id").notNull(),
    attemptId: uuid("attempt_id"),
    kind: manualPaymentEvidenceKind("kind").notNull(),
    senderPhone: text("sender_phone").notNull(),
    referenceText: text("reference_text"),
    contentType: text("content_type"),
    byteSize: integer("byte_size"),
    late: boolean("late").notNull().default(false),
    submissionKey: text("submission_key").notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("manual_payment_evidence_store_id_unique").on(table.storeId, table.id),
    uniqueIndex("manual_payment_evidence_submission_unique").on(
      table.storeId,
      table.submissionKey,
    ),
    uniqueIndex("manual_payment_evidence_order_late_unique").on(
      table.storeId,
      table.orderId,
      table.late,
    ),
    index("manual_payment_evidence_order_created_idx").on(
      table.storeId,
      table.orderId,
      table.submittedAt,
      table.id,
    ),
    check(
      "manual_payment_evidence_shape",
      sql`(${table.kind} = 'reference' and ${table.referenceText} is not null and ${table.contentType} is null and ${table.byteSize} is null)
        or (${table.kind} = 'screenshot' and ${table.referenceText} is null and ${table.contentType} is not null and ${table.byteSize} > 0)`,
    ),
    foreignKey({
      name: "manual_payment_evidence_order_store_fk",
      columns: [table.orderId, table.storeId],
      foreignColumns: [orders.id, orders.storeId],
    }).onDelete("cascade"),
    foreignKey({
      name: "manual_payment_evidence_attempt_store_fk",
      columns: [table.attemptId, table.storeId],
      foreignColumns: [manualPaymentAttempts.id, manualPaymentAttempts.storeId],
    }).onDelete("restrict"),
  ],
);

export const manualPaymentEvidenceBlobs = pgTable(
  "manual_payment_evidence_blobs",
  {
    evidenceId: uuid("evidence_id")
      .primaryKey()
      .references(() => manualPaymentEvidence.id, { onDelete: "cascade" }),
    storeId: uuid("store_id").notNull(),
    bytes: bytea("bytes").notNull(),
  },
  (table) => [
    foreignKey({
      name: "manual_payment_evidence_blobs_evidence_store_fk",
      columns: [table.evidenceId, table.storeId],
      foreignColumns: [manualPaymentEvidence.id, manualPaymentEvidence.storeId],
    }).onDelete("cascade"),
  ],
);

export const manualPaymentReviews = pgTable(
  "manual_payment_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    evidenceId: uuid("evidence_id").notNull(),
    reviewerUserId: uuid("reviewer_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    source: manualPaymentEventSource("source").notNull(),
    decision: manualPaymentReviewDecision("decision").notNull(),
    reason: text("reason").notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("manual_payment_reviews_store_id_unique").on(table.storeId, table.id),
    uniqueIndex("manual_payment_reviews_evidence_unique").on(table.evidenceId),
    index("manual_payment_reviews_order_created_idx").on(
      table.storeId,
      table.orderId,
      table.reviewedAt,
      table.id,
    ),
    foreignKey({
      name: "manual_payment_reviews_evidence_store_fk",
      columns: [table.evidenceId, table.storeId],
      foreignColumns: [manualPaymentEvidence.id, manualPaymentEvidence.storeId],
    }).onDelete("cascade"),
    foreignKey({
      name: "manual_payment_reviews_order_store_fk",
      columns: [table.orderId, table.storeId],
      foreignColumns: [orders.id, orders.storeId],
    }).onDelete("cascade"),
  ],
);

export const manualPaymentEvents = pgTable(
  "manual_payment_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    storeId: uuid("store_id").notNull(),
    orderId: uuid("order_id").notNull(),
    evidenceId: uuid("evidence_id"),
    actorUserId: uuid("actor_user_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    source: manualPaymentEventSource("source").notNull(),
    action: manualPaymentEventAction("action").notNull(),
    fromPaymentStatus: checkoutPaymentStatus("from_payment_status").notNull(),
    toPaymentStatus: checkoutPaymentStatus("to_payment_status").notNull(),
    orderRevision: integer("order_revision").notNull(),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("manual_payment_events_order_created_idx").on(
      table.storeId,
      table.orderId,
      table.createdAt,
      table.id,
    ),
    check("manual_payment_events_revision_nonnegative", sql`${table.orderRevision} >= 0`),
    foreignKey({
      name: "manual_payment_events_order_store_fk",
      columns: [table.orderId, table.storeId],
      foreignColumns: [orders.id, orders.storeId],
    }).onDelete("cascade"),
    foreignKey({
      name: "manual_payment_events_evidence_store_fk",
      columns: [table.evidenceId, table.storeId],
      foreignColumns: [manualPaymentEvidence.id, manualPaymentEvidence.storeId],
    }).onDelete("cascade"),
  ],
);

export type User = typeof users.$inferSelect;
export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  storeId: uuid("store_id").notNull(),
  buyerId: uuid("buyer_id").notNull(),
  contextKind: text("context_kind").$type<ContextRef["kind"]>().notNull(),
  contextId: uuid("context_id"),
  context: jsonb("context").$type<ContextSnapshot>().notNull(),
  status: text("status").$type<ConversationStatus>().notNull(),
  version: integer("version").notNull().default(0),
  lastSeq: integer("last_seq").notNull().default(0),
  lastActivityAt: timestamp("last_activity_at", { withTimezone: true, precision: 3 }).notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
}, (t) => [
  unique("conversations_store_id_unique").on(t.storeId, t.id),
  unique("conversations_store_thread_buyer_unique").on(t.storeId, t.id, t.buyerId),
  foreignKey({
    name: "conversations_store_buyer_fk",
    columns: [t.storeId, t.buyerId],
    foreignColumns: [channelBuyers.storeId, channelBuyers.id],
  }).onDelete("cascade"),
  uniqueIndex("conversations_open_context_unique")
    .on(t.storeId, t.buyerId, t.contextKind, sql`coalesce(${t.contextId}, '00000000-0000-0000-0000-000000000000'::uuid)`)
    .where(sql`${t.status} <> 'closed'`),
  index("conversations_inbox_idx").on(
    t.storeId, sql`(case when ${t.status} = 'waiting_for_merchant' then 0 else 1 end)`,
    t.lastActivityAt.desc(), t.id.desc(),
  ),
  check("conversations_context_valid", sql`
    ((${t.contextKind} in ('store', 'cart', 'shipping') and ${t.contextId} is null) or
      (${t.contextKind} in ('product', 'order') and ${t.contextId} is not null))
    and (${t.context}->>'kind' = ${t.contextKind}) is true
  `),
  check("conversations_status_valid", sql`${t.status} in ('waiting_for_merchant', 'waiting_for_buyer', 'closed')
    and (${t.status} = 'closed') = (${t.closedAt} is not null)`),
  check("conversations_version_valid", sql`${t.version} >= ${t.lastSeq} and ${t.lastSeq} >= 0`),
]);

export const conversationMessages = pgTable("conversation_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  storeId: uuid("store_id").notNull(),
  conversationId: uuid("conversation_id").notNull(),
  seq: integer("seq").notNull(),
  senderRole: text("sender_role").$type<SenderRole>().notNull(),
  senderBuyerId: uuid("sender_buyer_id"),
  senderUserId: uuid("sender_user_id").references(() => users.id, { onDelete: "restrict" }),
  text: text("text").notNull(),
  parentId: uuid("parent_id"),
  fingerprint: text("fingerprint").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
}, (t) => [
  unique("conversation_messages_thread_id_unique").on(t.storeId, t.conversationId, t.id),
  unique("conversation_messages_thread_seq_unique").on(t.storeId, t.conversationId, t.seq),
  index("conversation_messages_actor_rate_idx").on(t.storeId, t.senderRole,
    sql`coalesce(${t.senderBuyerId}, ${t.senderUserId})`, t.createdAt),
  foreignKey({
    name: "conversation_messages_thread_fk",
    columns: [t.storeId, t.conversationId],
    foreignColumns: [conversations.storeId, conversations.id],
  }).onDelete("cascade"),
  foreignKey({
    name: "conversation_messages_thread_buyer_fk",
    columns: [t.storeId, t.conversationId, t.senderBuyerId],
    foreignColumns: [conversations.storeId, conversations.id, conversations.buyerId],
  }).onDelete("cascade"),
  foreignKey({
    name: "conversation_messages_parent_fk",
    columns: [t.storeId, t.conversationId, t.parentId],
    foreignColumns: [t.storeId, t.conversationId, t.id],
  }),
  check("conversation_messages_sender_valid", sql`
    (${t.senderRole} = 'buyer' and ${t.senderBuyerId} is not null and ${t.senderUserId} is null) or
    (${t.senderRole} = 'merchant' and ${t.senderUserId} is not null and ${t.senderBuyerId} is null)
  `),
  check("conversation_messages_content_valid", sql`${t.seq} > 0 and char_length(${t.text}) between 1 and 1500
    and ${t.parentId} is distinct from ${t.id} and char_length(${t.fingerprint}) = 64`),
]);

export const conversationMessageSources = pgTable("conversation_message_sources", {
  storeId: uuid("store_id").notNull(),
  key: text("key").notNull(),
  conversationId: uuid("conversation_id").notNull(),
  messageId: uuid("message_id").notNull(),
}, (t) => [
  primaryKey({ columns: [t.storeId, t.key] }),
  index("conversation_message_sources_message_idx").on(t.storeId, t.conversationId, t.messageId),
  foreignKey({
    name: "conversation_message_sources_message_fk",
    columns: [t.storeId, t.conversationId, t.messageId],
    foreignColumns: [conversationMessages.storeId, conversationMessages.conversationId, conversationMessages.id],
  }).onDelete("cascade"),
  check("conversation_message_sources_key_valid", sql`char_length(${t.key}) = 64`),
]);

export const conversationDeliveries = pgTable("conversation_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  storeId: uuid("store_id").notNull(),
  conversationId: uuid("conversation_id").notNull(),
  messageId: uuid("message_id").notNull(),
  recipientRole: text("recipient_role").$type<SenderRole>().notNull(),
  destination: text("destination"),
  routeStamp: text("route_stamp"),
  status: text("status").$type<DeliveryStatus>().notNull(),
  failure: text("failure").$type<DeliveryFailure>(),
  attempts: integer("attempts").notNull().default(0),
  fallbackUsed: boolean("fallback_used").notNull().default(false),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  claimToken: uuid("claim_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  externalMessageId: text("external_message_id"),
}, (t) => [
  unique("conversation_deliveries_message_unique").on(t.storeId, t.conversationId, t.messageId),
  foreignKey({
    name: "conversation_deliveries_message_fk",
    columns: [t.storeId, t.conversationId, t.messageId],
    foreignColumns: [conversationMessages.storeId, conversationMessages.conversationId, conversationMessages.id],
  }).onDelete("cascade"),
  index("conversation_deliveries_ready_idx").on(t.storeId, t.nextAttemptAt, t.id)
    .where(sql`${t.status} = 'pending'`),
  index("conversation_deliveries_leases_idx").on(t.storeId, t.leaseUntil, t.id)
    .where(sql`${t.status} = 'claimed'`),
  index("conversation_deliveries_expiry_idx").on(t.storeId, t.expiresAt, t.id)
    .where(sql`${t.status} in ('pending', 'claimed')`),
  check("conversation_deliveries_state_valid", sql`
    ${t.status} in ('pending', 'claimed', 'sent', 'failed', 'unknown')
    and ${t.recipientRole} in ('buyer', 'merchant') and ${t.attempts} >= 0
    and (${t.status} = 'claimed') = (${t.claimToken} is not null)
    and (${t.status} = 'claimed') = (${t.leaseUntil} is not null)
    and (${t.startedAt} is null or ${t.status} = 'claimed')
    and (${t.status} = 'sent') = (${t.externalMessageId} is not null)
    and (${t.status} in ('failed', 'unknown')) = (${t.failure} is not null)
    and (${t.destination} is null) = (${t.routeStamp} is null)
    and (${t.status} = 'failed' or ${t.destination} is not null)
  `),
]);

export const conversationTelegramPolicies = pgTable("conversation_telegram_policies", {
  storeId: uuid("store_id").primaryKey().references(() => stores.id, { onDelete: "cascade" }),
  storeBotFallbackEnabled: boolean("store_bot_fallback_enabled").notNull().default(false),
  merchantRelayDisabledAt: timestamp("merchant_relay_disabled_at", { withTimezone: true }),
});

// The channel adapter owns interpretation of the provider identity and activation stamp.
export const conversationTelegramBindings = pgTable("conversation_telegram_bindings", {
  id: uuid("id").primaryKey().defaultRandom(),
  storeId: uuid("store_id").notNull(),
  storeBotId: uuid("store_bot_id"),
  notificationBotId: uuid("notification_bot_id"),
  providerBotId: text("provider_bot_id").notNull(),
  activationStamp: text("activation_stamp").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  chatId: text("chat_id").notNull(),
  telegramUserId: text("telegram_user_id").notNull(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).notNull(),
  testedAt: timestamp("tested_at", { withTimezone: true }),
  consentedAt: timestamp("consented_at", { withTimezone: true }).notNull(),
  unreachableAt: timestamp("unreachable_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [
  unique("conversation_telegram_bindings_store_id_unique").on(t.storeId, t.id),
  uniqueIndex("conversation_telegram_bindings_store_bot_unique").on(t.storeId, t.storeBotId)
    .where(sql`${t.revokedAt} is null and ${t.storeBotId} is not null`),
  uniqueIndex("conversation_telegram_bindings_notification_unique").on(t.storeId, t.notificationBotId)
    .where(sql`${t.revokedAt} is null and ${t.notificationBotId} is not null`),
  foreignKey({
    name: "conversation_telegram_bindings_store_bot_fk",
    columns: [t.storeId, t.storeBotId],
    foreignColumns: [channelConnections.storeId, channelConnections.id],
  }).onDelete("cascade"),
  foreignKey({
    name: "conversation_telegram_bindings_notification_bot_fk",
    columns: [t.storeId, t.notificationBotId],
    foreignColumns: [notificationBots.storeId, notificationBots.id],
  }).onDelete("cascade"),
  check("conversation_telegram_bindings_one_bot", sql`num_nonnulls(${t.storeBotId}, ${t.notificationBotId}) = 1`),
]);

export const conversationTelegramChallenges = pgTable("conversation_telegram_challenges", {
  id: uuid("id").primaryKey().defaultRandom(),
  storeId: uuid("store_id").notNull(),
  storeBotId: uuid("store_bot_id"),
  notificationBotId: uuid("notification_bot_id"),
  providerBotId: text("provider_bot_id").notNull(),
  activationStamp: text("activation_stamp").notNull(),
  ownerUserId: uuid("owner_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  tokenHash: text("token_hash").notNull(),
  expectedTelegramUserId: text("expected_telegram_user_id"),
  confirmationHash: text("confirmation_hash"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  observedChatId: text("observed_chat_id"),
  observedTelegramUserId: text("observed_telegram_user_id"),
  observedAt: timestamp("observed_at", { withTimezone: true }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  testedAt: timestamp("tested_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("conversation_telegram_challenges_token_unique").on(t.tokenHash),
  index("conversation_telegram_challenges_bot_idx").on(t.storeId, t.storeBotId, t.createdAt),
  index("conversation_telegram_challenges_notification_idx").on(t.storeId, t.notificationBotId, t.createdAt),
  foreignKey({
    name: "conversation_telegram_challenges_store_bot_fk",
    columns: [t.storeId, t.storeBotId],
    foreignColumns: [channelConnections.storeId, channelConnections.id],
  }).onDelete("cascade"),
  foreignKey({
    name: "conversation_telegram_challenges_notification_bot_fk",
    columns: [t.storeId, t.notificationBotId],
    foreignColumns: [notificationBots.storeId, notificationBots.id],
  }).onDelete("cascade"),
  check("conversation_telegram_challenges_one_bot", sql`num_nonnulls(${t.storeBotId}, ${t.notificationBotId}) = 1`),
  check("conversation_telegram_challenges_state_valid", sql`
    ${t.expiresAt} > ${t.createdAt}
    and num_nonnulls(${t.observedChatId}, ${t.observedTelegramUserId}, ${t.observedAt}, ${t.confirmationHash}) in (0, 4)
    and (${t.confirmedAt} is null or ${t.observedAt} is not null)
    and (${t.testedAt} is null) = (${t.confirmedAt} is null)
  `),
]);

export const conversationTelegramMessages = pgTable("conversation_telegram_messages", {
  storeId: uuid("store_id").notNull(),
  endpointKey: text("endpoint_key").notNull(),
  chatId: text("chat_id").notNull(),
  telegramMessageId: text("telegram_message_id").notNull(),
  conversationId: uuid("conversation_id").notNull(),
  messageId: uuid("message_id").notNull(),
  recipientBindingId: uuid("recipient_binding_id"),
  viewerRole: text("viewer_role").$type<SenderRole>().notNull(),
  direction: text("direction").$type<"inbound" | "delivered">().notNull(),
}, (t) => [
  primaryKey({ columns: [t.storeId, t.endpointKey, t.chatId, t.telegramMessageId] }),
  index("conversation_telegram_messages_parent_idx")
    .on(t.storeId, t.conversationId, t.messageId, t.endpointKey, t.chatId),
  index("conversation_telegram_messages_binding_idx").on(t.storeId, t.recipientBindingId),
  foreignKey({
    name: "conversation_telegram_messages_canonical_fk",
    columns: [t.storeId, t.conversationId, t.messageId],
    foreignColumns: [conversationMessages.storeId, conversationMessages.conversationId, conversationMessages.id],
  }).onDelete("cascade"),
  foreignKey({
    name: "conversation_telegram_messages_binding_fk",
    columns: [t.storeId, t.recipientBindingId],
    foreignColumns: [conversationTelegramBindings.storeId, conversationTelegramBindings.id],
  }).onDelete("cascade"),
  check("conversation_telegram_messages_role_valid", sql`${t.viewerRole} in ('buyer', 'merchant')
    and ${t.direction} in ('inbound', 'delivered')
    and (${t.recipientBindingId} is null or ${t.viewerRole} = 'merchant')`),
]);

export const conversationTelegramPrompts = pgTable("conversation_telegram_prompts", {
  id: uuid("id").primaryKey().defaultRandom(),
  storeId: uuid("store_id").notNull().references(() => stores.id, { onDelete: "cascade" }),
  endpointKey: text("endpoint_key").notNull(),
  chatId: text("chat_id").notNull(),
  telegramMessageId: text("telegram_message_id").notNull(),
  telegramUserId: text("telegram_user_id").notNull(),
  inputRevision: integer("input_revision"),
  actorRole: text("actor_role").$type<SenderRole>().notNull(),
  recipientBindingId: uuid("recipient_binding_id"),
  conversationId: uuid("conversation_id"),
  parentId: uuid("parent_id"),
  context: jsonb("context").$type<ContextRef>(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
}, (t) => [
  unique("conversation_telegram_prompts_locator_unique").on(t.storeId, t.endpointKey, t.chatId, t.telegramMessageId),
  index("conversation_telegram_prompts_open_chat_idx").on(t.storeId, t.endpointKey, t.chatId, t.telegramUserId)
    .where(sql`${t.consumedAt} is null and ${t.cancelledAt} is null and ${t.inputRevision} is not null`),
  index("conversation_telegram_prompts_expiry_idx").on(t.expiresAt),
  index("conversation_telegram_prompts_binding_idx").on(t.storeId, t.recipientBindingId),
  foreignKey({
    name: "conversation_telegram_prompts_parent_fk",
    columns: [t.storeId, t.conversationId, t.parentId],
    foreignColumns: [conversationMessages.storeId, conversationMessages.conversationId, conversationMessages.id],
  }).onDelete("cascade"),
  foreignKey({
    name: "conversation_telegram_prompts_binding_fk",
    columns: [t.storeId, t.recipientBindingId],
    foreignColumns: [conversationTelegramBindings.storeId, conversationTelegramBindings.id],
  }).onDelete("cascade"),
  check("conversation_telegram_prompts_target_valid", sql`
    ((${t.actorRole} = 'buyer' and ${t.context} is not null and ${t.conversationId} is null and ${t.parentId} is null)
      or (${t.actorRole} in ('buyer', 'merchant') and ${t.context} is null and ${t.conversationId} is not null
        and ${t.parentId} is not null))
    and num_nonnulls(${t.consumedAt}, ${t.cancelledAt}) <= 1
    and (${t.recipientBindingId} is null or ${t.actorRole} = 'merchant')
  `),
]);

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
export type CheckoutCart = typeof checkoutCarts.$inferSelect;
export type CheckoutCartItem = typeof checkoutCartItems.$inferSelect;
export type CheckoutQuote = typeof checkoutQuotes.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderLine = typeof orderLines.$inferSelect;
export type OrderEvent = typeof orderEvents.$inferSelect;
export type InventoryReservation = typeof inventoryReservations.$inferSelect;
export type NotificationIntent = typeof notificationIntents.$inferSelect;
export type NotificationBot = typeof notificationBots.$inferSelect;
export type NotificationBotAttempt = typeof notificationBotAttempts.$inferSelect;
export type NotificationTarget = typeof notificationTargets.$inferSelect;
export type NotificationEvent = typeof notificationEvents.$inferSelect;
export type NotificationDeliveryAttempt = typeof notificationDeliveryAttempts.$inferSelect;
export type SchedulerLease = typeof schedulerLeases.$inferSelect;
export type ManualWalletSetting = typeof manualWalletSettings.$inferSelect;
export type ManualPaymentAttempt = typeof manualPaymentAttempts.$inferSelect;
export type ManualPaymentEvidence = typeof manualPaymentEvidence.$inferSelect;
export type ManualPaymentReview = typeof manualPaymentReviews.$inferSelect;
export type ManualPaymentEvent = typeof manualPaymentEvents.$inferSelect;

// This is deliberately not a generic checkout override. The one approved Stage
// permit is never reissued, deleted or auto-seeded. FK/transition/terminal
// trigger details are defined in drizzle/0042_staging_cod_permits.sql.
export const stagingCodPermits = pgTable("staging_cod_permits", {
  id: uuid("id").primaryKey(),
  storeId: uuid("store_id").notNull().unique().references(() => stores.id, { onDelete: "restrict" }),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  approvedBy: uuid("approved_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  buyerId: uuid("buyer_id").notNull(),
  skuId: uuid("sku_id").notNull(),
  zoneId: uuid("zone_id").notNull(),
  unitPriceMinor: integer("unit_price_minor").notNull(),
  shippingFeeMinor: integer("shipping_fee_minor").notNull(),
  serviceId: text("service_id").notNull(),
  releaseSha: text("release_sha").notNull(),
  storefrontConnectionId: uuid("storefront_connection_id").notNull(),
  storefrontActivatedAt: timestamp("storefront_activated_at", { withTimezone: true }).notNull(),
  notificationTargetId: uuid("notification_target_id").notNull(),
  targetGeneration: integer("target_generation").notNull(),
  enrollmentApprovedAt: timestamp("enrollment_approved_at", { withTimezone: true }).notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  boundQuoteId: uuid("bound_quote_id").unique(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  consumedOrderId: uuid("consumed_order_id").unique(),
}, (t) => [
  check("staging_cod_permit_scope", sql`${t.storeId} = ${sql.raw("'" + stagingCodPin.store.replaceAll("'", "''") + "'")}::uuid
    and ${t.serviceId} = ${sql.raw("'" + stagingCodPin.service.replaceAll("'", "''") + "'")} and ${t.releaseSha} collate pg_catalog."C" ~ '^[0-9a-f]{40}$'`),
  check("staging_cod_permit_window", sql`isfinite(${t.approvedAt}) and isfinite(${t.expiresAt})
    and ${t.expiresAt} > ${t.approvedAt} and ${t.expiresAt} <= ${t.approvedAt} + interval '4 hours'`),
  check("staging_cod_permit_money", sql`${t.unitPriceMinor} > 0 and ${t.shippingFeeMinor} >= 0
    and ${t.unitPriceMinor}::bigint + ${t.shippingFeeMinor} <= 2147483647`),
  check("staging_cod_permit_generation", sql`${t.targetGeneration} > 0`),
  check("staging_cod_permit_spent_pair", sql`(${t.consumedAt} is null) = (${t.consumedOrderId} is null)
    and (${t.consumedAt} is null or (${t.boundQuoteId} is not null and
      ${t.approvedAt} <= ${t.consumedAt} and ${t.consumedAt} < ${t.expiresAt}))`),
  foreignKey({ name: "staging_cod_permit_buyer_fk", columns: [t.storeId,t.buyerId],
    foreignColumns: [channelBuyers.storeId,channelBuyers.id] }).onDelete("restrict"),
  foreignKey({ name: "staging_cod_permit_sku_fk", columns: [t.storeId,t.skuId],
    foreignColumns: [productSkus.storeId,productSkus.id] }).onDelete("restrict"),
  foreignKey({ name: "staging_cod_permit_zone_fk", columns: [t.storeId,t.zoneId],
    foreignColumns: [storeShippingZones.storeId,storeShippingZones.id] }).onDelete("restrict"),
  foreignKey({ name: "staging_cod_permit_connection_fk", columns: [t.storeId,t.storefrontConnectionId],
    foreignColumns: [channelConnections.storeId,channelConnections.id] }).onDelete("restrict"),
  foreignKey({ name: "staging_cod_permit_target_fk", columns: [t.storeId,t.notificationTargetId],
    foreignColumns: [notificationTargets.storeId,notificationTargets.id] }).onDelete("restrict"),
  foreignKey({ name: "staging_cod_permit_quote_fk", columns: [t.storeId,t.boundQuoteId],
    foreignColumns: [checkoutQuotes.storeId,checkoutQuotes.id] }).onDelete("restrict"),
  foreignKey({ name: "staging_cod_permit_order_fk", columns: [t.storeId,t.consumedOrderId],
    foreignColumns: [orders.storeId,orders.id] }).onDelete("restrict"),
]);
