import { and, eq, sql } from "drizzle-orm";
import {
  categories, channelBuyers, channelConnections, inventory, memberships, orders, products, productSkus,
  storeShippingZones, stores, users,
} from "../src/db/schema";
import type { Database, Transaction } from "../src/db/types";
import {
  addProductToCartTx, confirmCheckoutTx, isDeliveryZoneAllowed, isPaymentMethodAvailable, loadCheckoutPolicy,
  prepareCheckoutQuoteTx, setCartPaymentMethodTx, setCartZoneTx, updateCartFieldTx,
} from "../src/modules/checkout";
import { openOrReuseAndAppend, type ContextRef } from "../src/modules/conversations";
import { sumActiveReservations } from "../src/modules/inventory";
import { completeBuyerIntent, loadOrderReceiptIntent, loadWalletInstructionsIntent } from "../src/modules/notifications/delivery-intents";
import { recordPaymentSenderPhoneTx, submitManualPaymentEvidenceTx } from "../src/modules/payments";

const MIGRATOR_ROLE = "nokmel_migrator";
const STAGING_DOMAIN = /^[a-z0-9-]+-staging\.onrender\.com$/;
const NEON_DIRECT_HOST = /^ep-[a-z0-9-]+\.c-[0-9]+\.[a-z0-9-]+\.aws\.neon\.tech$/;
const ISOLATED_STAGE_DATABASE = /^[a-z0-9_]+_staging_clean$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FIXTURE_ID = "efad844e-0068-4644-b269-27bc2e51be67";
const FIXTURE_PREFIX = "nokmel-stage-fixture-v1";
const DISABLED_PLACEHOLDER = "not-a-credential:nokmel-synthetic-fixture";
const INVALID_WEBHOOK = "https://nokmel-stage-fixture.invalid/disabled";
const SUPPRESSED_INTENT = "staging_synthetic_no_transport";

// A deliberately invalid international number (country code cannot start
// with zero), and explicit notices. These are not a reachable wallet or PII.
export const SYNTHETIC_WALLET = {
  recipientName: "Nokmel Staging Dummy Wallet",
  recipientPhone: "+000000000000",
  instructionsAr: "اختبار نكمل فقط. لا ترسل أي أموال.",
  instructionsEn: "Nokmel synthetic fixture. Do not transfer money.",
} as const;

const BUYERS = {
  product: { name: "مشتري نكمل التجريبي (عطر)", locale: "ar" },
  inbox: { name: "Nokmel synthetic shopper (store)", locale: "en" },
  shipping: { name: "مشتري نكمل التجريبي (الشحن)", locale: "ar" },
  cod: { name: "Nokmel synthetic shopper (COD)", locale: "en" },
  review: { name: "مشتري نكمل التجريبي (إثبات غير حقيقي)", locale: "ar" },
} as const;
type BuyerPurpose = keyof typeof BUYERS;
type Phase = "inbox" | "cod" | "wallet";
type FixtureOptions = {
  storeId: string; expectedStoreName: string; phase: Phase; apply: boolean; expectedHostedDatabase?: string;
};

export class StageFixtureError extends Error {}
const requireCondition: (condition: unknown, message: string) => asserts condition = (condition, message) => {
  if (!condition) throw new StageFixtureError(message);
};

export function approvedStageFixtureConfig(env: NodeJS.ProcessEnv) {
  const flag = (key: string) => env[key] === "true";
  const storeId = env.NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID;
  const expectedStoreName = env.NOKMEL_STAGING_FIXTURE_STORE_NAME;
  const expectedOrigin = env.NOKMEL_STAGING_FIXTURE_EXPECTED_ORIGIN;
  const origin = URL.parse(env.APP_ORIGIN ?? "");
  requireCondition(env.NODE_ENV === "production" && env.NOKMEL_DEPLOYMENT_ENV === "staging" &&
    flag("NOKMEL_STAGING_ACCESS_ENABLED") && origin && origin.origin === expectedOrigin &&
    origin.origin === env.APP_ORIGIN && origin.protocol === "https:" && !origin.port && STAGING_DOMAIN.test(origin.hostname) &&
    flag("NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS") && flag("CONVERSATIONS_ENABLED") &&
    storeId && UUID.test(storeId) && env.CONVERSATIONS_PILOT_STORE_IDS === storeId &&
    expectedStoreName && expectedStoreName === expectedStoreName.trim(),
  "Protected one-store Staging configuration required.");
  requireCondition([
    "TELEGRAM_LINKING_APPROVED", "TELEGRAM_MANAGED_BOTS_ENABLED", "TELEGRAM_DIRECT_CREATION_ENABLED",
    "TELEGRAM_NOTIFICATION_BOT_APPROVED", "NOTIFICATION_SCHEDULER_APPROVED",
  ].every(key => !flag(key)) && [
    "TELEGRAM_STOREFRONT_MANAGER_TOKEN", "TELEGRAM_MERCHANT_MANAGER_TOKEN",
  ].every(key => !env[key]), "Staging provider flags/tokens must remain off.");
  const connection = env.DATABASE_MIGRATION_URL;
  const target = env.NOKMEL_STAGING_FIXTURE_EXPECTED_DATABASE_TARGET;
  requireCondition(connection && target, "Isolated Staging migrator configuration and separate approved target required.");
  const url = URL.parse(connection);
  const database = url?.pathname.slice(1);
  requireCondition(url && ["postgres:", "postgresql:"].includes(url.protocol)
    && NEON_DIRECT_HOST.test(url.hostname) && !url.hostname.split(".")[0].endsWith("-pooler")
    && (url.port === "" || url.port === "5432") && database && ISOLATED_STAGE_DATABASE.test(database)
    && target === `${url.hostname}/${database}` && url.username === MIGRATOR_ROLE && !url.hash
    && [...url.searchParams.keys()].every(key => key === "sslmode" || key === "channel_binding")
    && url.searchParams.getAll("sslmode").every(mode => mode === "require" || mode === "verify-full")
    && url.searchParams.getAll("channel_binding").every(mode => mode === "require" || mode === "prefer"),
  "Exact isolated Staging migrator target required.");
  return { connection, storeId, expectedStoreName, expectedHostedDatabase: database };
}

async function assertUnaffectedFixture(tx: Transaction, storeId: string): Promise<void> {
  // No result may expose identity, address, message, provider or payment data.
  // Exact suspended connection placeholders and every buyer must be from this
  // operator fixture, or the transaction refuses to proceed.
  const allowedBuyerIds = Object.keys(BUYERS).map(key => `${FIXTURE_PREFIX}:${key}`);
  const [result] = await tx.execute<{ unsafe: boolean }>(sql`
    SELECT (
      EXISTS (SELECT 1 FROM public.channel_connections WHERE store_id=${storeId} AND (
        id<>${FIXTURE_ID} OR status<>'suspended' OR provider_bot_id IS NOT NULL OR bot_username IS NOT NULL OR
        provider_verified_at IS NOT NULL OR activated_at IS NOT NULL OR linked_telegram_user_id IS NOT NULL OR
        linked_telegram_chat_id IS NOT NULL OR linked_telegram_username IS NOT NULL OR
        bot_token_ciphertext<>${DISABLED_PLACEHOLDER} OR webhook_secret_hash<>${DISABLED_PLACEHOLDER} OR
        webhook_secret_ciphertext<>${DISABLED_PLACEHOLDER} OR webhook_url<>${INVALID_WEBHOOK}
      )) OR
      EXISTS (SELECT 1 FROM public.channel_buyers WHERE store_id=${storeId} AND (
        connection_id<>${FIXTURE_ID} OR provider_bot_id<>${FIXTURE_PREFIX} OR username IS NOT NULL OR
        provider_user_id NOT IN (${sql.join(allowedBuyerIds.map(id => sql`${id}`), sql`, `)})
      )) OR
      EXISTS (SELECT 1 FROM public.channel_link_attempts WHERE store_id=${storeId}) OR
      EXISTS (SELECT 1 FROM public.channel_updates WHERE store_id=${storeId}) OR
      EXISTS (SELECT 1 FROM public.notification_bots WHERE store_id=${storeId}) OR
      EXISTS (SELECT 1 FROM public.notification_targets WHERE store_id=${storeId}) OR
      EXISTS (SELECT 1 FROM public.conversation_telegram_bindings WHERE store_id=${storeId}) OR
      EXISTS (SELECT 1 FROM public.conversation_deliveries WHERE store_id=${storeId} AND status IN ('pending','claimed')) OR
      EXISTS (SELECT 1 FROM public.notification_events WHERE store_id=${storeId}) OR
      EXISTS (SELECT 1 FROM public.notification_intents WHERE store_id=${storeId} AND
        (status<>'failed' OR next_attempt_at IS NOT NULL OR lease_until IS NOT NULL OR
         last_error_code IS DISTINCT FROM ${SUPPRESSED_INTENT}))
    ) AS unsafe`);
  requireCondition(result?.unsafe === false, "Fixture has unexpected customer, integration, or delivery state.");
}

async function seedBuyer(tx: Transaction, storeId: string, purpose: BuyerPurpose): Promise<string> {
  const providerUserId = `${FIXTURE_PREFIX}:${purpose}`;
  await tx.insert(channelBuyers).values({
    storeId, connectionId: FIXTURE_ID, providerBotId: FIXTURE_PREFIX, providerUserId,
    displayName: BUYERS[purpose].name, locale: BUYERS[purpose].locale,
  }).onConflictDoNothing({ target: [channelBuyers.connectionId, channelBuyers.providerBotId, channelBuyers.providerUserId] });
  const [buyer] = await tx.select({ id: channelBuyers.id }).from(channelBuyers).where(and(
    eq(channelBuyers.storeId, storeId), eq(channelBuyers.connectionId, FIXTURE_ID),
    eq(channelBuyers.providerBotId, FIXTURE_PREFIX), eq(channelBuyers.providerUserId, providerUserId),
  ));
  requireCondition(buyer, "Cannot resolve the synthetic buyer.");
  return buyer.id;
}

async function inbound(tx: Transaction, input: {
  storeId: string; buyerId: string; purpose: BuyerPurpose; text: string; context: ContextRef;
}) {
  return openOrReuseAndAppend(tx, {
    storeId: input.storeId,
    actor: { kind: "buyer", buyerId: input.buyerId, channel: async (locked, storeId) => {
      const [candidate] = await locked.select({ id: channelBuyers.id }).from(channelBuyers)
        .innerJoin(channelConnections, and(
          eq(channelConnections.id, channelBuyers.connectionId), eq(channelConnections.storeId, channelBuyers.storeId),
        ))
        .where(and(eq(channelBuyers.id, input.buyerId), eq(channelBuyers.storeId, input.storeId),
          eq(channelBuyers.connectionId, FIXTURE_ID), eq(channelBuyers.providerBotId, FIXTURE_PREFIX),
          eq(channelBuyers.providerUserId, `${FIXTURE_PREFIX}:${input.purpose}`), eq(channelConnections.status, "suspended")))
        .for("share");
      requireCondition(storeId === input.storeId && candidate, "Synthetic sender is outside the suspended fixture.");
    } },
    source: {
      kind: "channel", endpoint: FIXTURE_PREFIX, updateKey: `${input.purpose}:inbound:v1`, messageKey: `${input.purpose}:inbound:v1`,
    },
    route: { kind: "unavailable" },
    text: input.text,
    context: input.context,
  });
}

async function productForFixture(tx: Transaction, storeId: string, needed: number, tracking: boolean) {
  const candidates = await tx.select({
    id: products.id, skuId: productSkus.id, stock: inventory.onHand,
  }).from(products).innerJoin(categories, and(
    eq(categories.storeId, products.storeId), eq(categories.id, products.categoryId),
  )).innerJoin(productSkus, and(
    eq(productSkus.storeId, products.storeId), eq(productSkus.productId, products.id), eq(productSkus.isDefault, true),
  )).leftJoin(inventory, and(eq(inventory.storeId, productSkus.storeId), eq(inventory.skuId, productSkus.id)))
    .where(and(eq(products.storeId, storeId), eq(products.status, "published"), eq(products.saleEnabled, true), eq(categories.enabled, true)))
    .orderBy(products.id).limit(25);
  if (needed && tracking) {
    const reserved = await sumActiveReservations(tx, storeId, candidates.map(row => row.skuId));
    return candidates.find(row => (row.stock ?? 0) - (reserved.get(row.skuId) ?? 0) >= needed);
  }
  return candidates[0];
}

async function seedOrder(tx: Transaction, input: {
  storeId: string; buyerId: string; productId: string; zoneId: string; method: "cod" | "manual_wallet";
}) {
  const actor = { storeId: input.storeId, buyerId: input.buyerId };
  const { policy } = await loadCheckoutPolicy(tx, input.storeId);
  await addProductToCartTx(tx, actor, { productId: input.productId });
  if (policy.customer.name !== "hidden") await updateCartFieldTx(tx, actor, { field: "customerName", value: "NOKMEL SYNTHETIC ORDER" });
  if (policy.customer.phone !== "hidden") await updateCartFieldTx(tx, actor, { field: "customerPhone", value: SYNTHETIC_WALLET.recipientPhone });
  await updateCartFieldTx(tx, actor, { field: "addressText", value: "Nokmel staging fixture. Not a delivery address." });
  await setCartZoneTx(tx, actor, { zoneId: input.zoneId });
  await setCartPaymentMethodTx(tx, actor, { paymentMethod: input.method });
  const quote = await prepareCheckoutQuoteTx(tx, actor);
  const { order } = await confirmCheckoutTx(tx, actor, { checkoutKey: quote.checkoutKey, expectedVersion: quote.version });
  requireCondition(order.paymentMethod === input.method, "Checkout did not produce the requested synthetic payment method.");
  const intent = await (input.method === "cod" ? loadOrderReceiptIntent : loadWalletInstructionsIntent)(tx, input.storeId, order.id);
  requireCondition(intent?.status === "pending" && intent.buyerId === input.buyerId && intent.attempts === 0 &&
    intent.leaseToken === 0 && await completeBuyerIntent(tx, {
      intent, result: { outcome: "terminal", errorCode: SUPPRESSED_INTENT }, now: new Date(),
    }), "Could not close the synthetic buyer notification before commit.");

  if (input.method === "manual_wallet") {
    await recordPaymentSenderPhoneTx(tx, actor, { orderId: order.id, senderPhone: SYNTHETIC_WALLET.recipientPhone });
    const proof = await submitManualPaymentEvidenceTx(tx, actor, {
      orderId: order.id, submissionKey: `${FIXTURE_PREFIX}:reference`,
      evidence: { kind: "reference", reference: "NOKMEL-SYNTHETIC-NOT-A-TRANSFER-V1" },
    });
    requireCondition(!proof.late && proof.order.paymentStatus === "wallet_under_review", "Expected an unapplied synthetic wallet review.");
  }
  return order.id;
}

export async function seedSyntheticStageFixture(db: Database, options: FixtureOptions) {
  const { storeId, expectedStoreName, phase, apply, expectedHostedDatabase } = options;
  return db.transaction(async tx => {
    if (expectedHostedDatabase) {
      const [identity] = await tx.execute<{ db: string; role: string }>(sql`SELECT current_database() AS db, current_user AS role`);
      requireCondition(identity?.db === expectedHostedDatabase && identity.role === MIGRATOR_ROLE,
        "Wrong hosted fixture database, role, or store.");
    }
    const storeQuery = tx.select({ status: stores.status, name: stores.nameAr }).from(stores)
      .where(eq(stores.id, storeId)).limit(1);
    const [store] = await (apply ? storeQuery.for("update") : storeQuery);
    requireCondition(store?.status === "active" && store.name === expectedStoreName, "Exact active synthetic store name was not found.");
    await assertUnaffectedFixture(tx, storeId);

    const withOrders = phase === "cod" || phase === "wallet";
    const { store: sales, policy, wallet } = await loadCheckoutPolicy(tx, storeId);
    const walletIsSynthetic = wallet.enabled && wallet.recipientName === SYNTHETIC_WALLET.recipientName &&
      wallet.recipientPhone === SYNTHETIC_WALLET.recipientPhone && wallet.instructionsAr === SYNTHETIC_WALLET.instructionsAr &&
      wallet.instructionsEn === SYNTHETIC_WALLET.instructionsEn;

    if (!apply) return {
      applied: false, phase, intakeEnabled: sales.orderIntakeEnabled,
      codAvailable: isPaymentMethodAvailable(policy, "cod"), walletIsSynthetic,
    };
    if (phase === "wallet") requireCondition(walletIsSynthetic && isPaymentMethodAvailable(policy, "manual_wallet"),
      "Configure the exact fictional wallet using the audited merchant workflow before an explicit wallet fixture request.");
    const [owner] = await tx.select({ id: memberships.userId }).from(memberships).innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.storeId, storeId), eq(memberships.role, "owner"), eq(memberships.status, "active"), eq(users.status, "active")))
      .orderBy(memberships.userId).limit(1);
    requireCondition(owner, "Synthetic fixture store has no active merchant owner.");
    await tx.insert(channelConnections).values({
      id: FIXTURE_ID, storeId, status: "suspended", providerBotId: null, botUsername: null,
      botTokenCiphertext: DISABLED_PLACEHOLDER, webhookSecretHash: DISABLED_PLACEHOLDER,
      webhookSecretCiphertext: DISABLED_PLACEHOLDER, webhookUrl: INVALID_WEBHOOK, linkedByUserId: owner.id,
    }).onConflictDoNothing({ target: channelConnections.id });
    await assertUnaffectedFixture(tx, storeId);

    const orderPurpose = phase === "wallet" ? "review" : "cod";
    const orderBuyer = withOrders ? await seedBuyer(tx, storeId, orderPurpose) : null;
    const existingOrders = orderBuyer ? await tx.select({ id: orders.id, paymentMethod: orders.paymentMethod })
      .from(orders).where(and(eq(orders.storeId, storeId), eq(orders.buyerId, orderBuyer))).limit(2) : [];
    requireCondition(existingOrders.length <= 1, "Multiple synthetic orders found for this phase; no fixture state was changed.");
    const [existingOrder] = existingOrders;
    const method = phase === "wallet" ? "manual_wallet" : "cod";
    requireCondition(!existingOrder || existingOrder.paymentMethod === method, "The existing synthetic order does not match this phase.");
    const needed = withOrders && !existingOrder ? 1 : 0;
    const product = await productForFixture(tx, storeId, needed, policy.inventory.trackingEnabled);
    requireCondition(product, "The synthetic store has no eligible fixture product with enough stock.");
    let orderId: string | undefined = existingOrder?.id;
    if (needed && orderBuyer) {
      // This tool never resumes or pauses intake. Those are Founder actions.
      requireCondition(sales.orderIntakeEnabled, "Order intake is paused. Use the existing audited Founder resume/pause workflow separately.");
      requireCondition(policy.fulfillment.method === "delivery" && isPaymentMethodAvailable(policy, method),
        "Synthetic order fixtures require the existing delivery and payment policies.");
      const zones = await tx.select().from(storeShippingZones).where(eq(storeShippingZones.storeId, storeId)).orderBy(storeShippingZones.id);
      const zone = zones.find(row => isDeliveryZoneAllowed(policy, row));
      requireCondition(zone, "No eligible existing delivery group for synthetic checkout.");
      orderId = await seedOrder(tx, { storeId, buyerId: orderBuyer, productId: product.id, zoneId: zone.id, method });
    }

    const entries = [
      { purpose: "product", context: { kind: "product", id: product.id }, text: "اختبار نكمل: هل يتوفر هذا العطر بحجمين؟" },
      { purpose: "inbox", context: { kind: "store" }, text: "Nokmel synthetic test: Can I add gift wrapping?" },
      { purpose: "shipping", context: { kind: "shipping" }, text: "اختبار نكمل: هل يمكن الاستفسار عن التوصيل لمنطقة أخرى؟" },
    ] as const;
    for (const entry of entries) {
      await inbound(tx, { storeId, buyerId: await seedBuyer(tx, storeId, entry.purpose), ...entry });
    }
    if (orderBuyer && orderId) {
      await inbound(tx, {
        storeId, buyerId: orderBuyer, purpose: orderPurpose, context: { kind: "order", id: orderId },
        text: phase === "wallet" ? "اختبار نكمل: مرفق إثبات تجريبي، وليس تحويلاً حقيقياً."
          : "Nokmel synthetic test: What happens next with this test COD order?",
      });
    }
    await assertUnaffectedFixture(tx, storeId);
    return { applied: true, phase, addedOrder: Boolean(needed), walletIsSynthetic };
  });
}
