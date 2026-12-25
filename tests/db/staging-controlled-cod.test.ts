import postgres from "postgres";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { changeManagedBotEnrollment } from "@/modules/managed-bot-enrollment";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { migrateDatabase } from "../../src/db/migrate";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  categories, channelBuyers, channelBuyerSessions, channelConnections, channelLinkAttempts,
  checkoutCartItems, checkoutCarts, checkoutQuotes, inventory, inventoryReservations, managedBotAttempts,
  managedBotEnrollments, memberships, notificationBotAttempts, notificationBots, notificationEvents,
  notificationIntents, notificationTargets, orderLines, orders, products, productSkus, providerBotClaims, stores, storeShippingZones, users,
} from "@/db/schema";
import type { Database } from "@/db/types";
import { confirmCheckout, confirmCheckoutTx, prepareCheckoutQuote } from "@/modules/checkout";
import { authenticatedControlledCodActor, visibleControlledReview, controlledAlertAllowed } from "@/modules/channels/controlled-cod-witness";
import { historicalCodScope } from "@/modules/controlled-cod";
import { webhookConfigFingerprint } from "@/modules/channels/provider-bot-claim";
import { loadChannelView } from "@/modules/channels/load-view";
import { getPublicStorefront } from "@/modules/stores";
import { handleTelegramWebhook } from "@/modules/channels/webhook";
import { encodeChannelCallback } from "@/modules/channels/validation";
import { encryptChannelSecret, hashChannelSecret } from "@/modules/channels/secret-box";
import type { TelegramProvider } from "@/modules/channels/telegram-provider";
import { dispatchAllNotifications } from "@/modules/notifications";
import { executeOrderCommand } from "@/modules/orders";
import type { Principal } from "@/modules/identity";
import { createDisposableDatabase, openDatabase, testDatabaseUrl, type DisposableDatabase } from "./support";

const storeId = "58b86706-ffac-446d-9d2f-c79896bf08df";
const serviceId = "srv-dcj6akuc6qcc73af6skg";
const origin = "https://nokmel-rnd02c-staging.onrender.com";
const sha = "b".repeat(40);
const buyerTg = "77", ownerTg = "42";
const storefrontChild = "50001", merchantChild = "50002";
const secret = "W".repeat(43);

// These identifiers are pins only. All fixture rows, payloads and generated tokens
// are synthetic. The harness rejects non-loopback PostgreSQL addresses before
// creating a fresh isolated DB; no transport method can reach the network.
const operatorTest = "protected operator plans and applies one exact manifest; pin drift fails closed and emergency revoke survives expiry";
const operatorJob = process.env.CI === "true" && process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_JOB === "postgres";

// The operator's exact DB name and cluster-wide ACL checks cannot be simulated on a
// shared server. Create one owned PG18 server for this test only with the CI-cached image.
async function privateOperatorDatabase(): Promise<DisposableDatabase> {
  if (!operatorJob || testDatabaseUrl() !== "postgresql://nokmel_ci:nokmel_ci@127.0.0.1:5432/nokmel_ci")
    throw new Error("private operator fixture outside Foundation CI");
  const dir = mkdtempSync(join(tmpdir(), "nk-cod-business-"));
  const label = randomUUID(), password = randomUUID(), name = "nokmel_staging_clean";
  const docker = (...args: string[]) => {
    const r = spawnSync("docker", ["--host", "unix:///var/run/docker.sock", ...args], {
      encoding: "utf8", timeout: 20_000, env: { NODE_ENV:"test", PATH:process.env.PATH ?? "/usr/bin:/bin", HOME:dir, LC_ALL:"C" },
    });
    if (r.error || r.status !== 0) throw new Error("private operator PG18 fixture command failed");
    return r.stdout.trim();
  };
  let id = "";
  const drop = async () => {
    try {
      if (id) {
        if (docker("inspect", "--format", '{{index .Config.Labels "nokmel.cod-business"}}', id) !== label)
          throw new Error("fixture identity changed");
        docker("rm", "--force", "--volumes", id);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  try {
    const created = docker("create", "--pull=never", "--label", "nokmel.cod-business=" + label,
      "--publish", "127.0.0.1::5432", "--env", "POSTGRES_DB=postgres",
      "--env", "POSTGRES_USER=nokmel_migrator", "--env", "POSTGRES_PASSWORD=" + password, "postgres:18");
    if (!/^[0-9a-f]{64}$/.test(created)) throw new Error("invalid fixture id");
    id = created;
    docker("start", id);
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { docker("exec", id, "pg_isready", "-h", "127.0.0.1", "-U", "nokmel_migrator", "-d", "postgres"); ready = true; break; }
      catch { await delay(200); }
    }
    const port = /^127\.0\.0\.1:([1-9][0-9]*)$/.exec(docker("port", id, "5432/tcp"))?.[1];
    if (!ready || !port) throw new Error("private fixture not ready on loopback");
    docker("exec", id, "psql", "-Xq", "-v", "ON_ERROR_STOP=1", "-U", "nokmel_migrator", "-d", "postgres",
      "-c", "CREATE DATABASE nokmel_staging_clean OWNER nokmel_migrator OID 311296");
    const url = "postgresql://nokmel_migrator:" + password + "@127.0.0.1:" + port + "/" + name;
    await migrateDatabase(url, fileURLToPath(new URL("../../drizzle", import.meta.url)));
    return { name, url, drop };
  } catch (error) { await drop(); throw error; }
}

let isolated: DisposableDatabase | undefined, db: Database, close: (() => Promise<void>) | undefined;
beforeEach(async ({ task }) => {
  isolated = undefined; close = undefined;
  isolated = task.name === operatorTest ? await privateOperatorDatabase() : await createDisposableDatabase("controlled_cod");
  ({ db, close } = openDatabase(isolated.url));
}, 120_000);
afterEach(async () => {
  vi.unstubAllEnvs();
  try { await close?.(); } finally { await isolated?.drop(); }
});

function arm(permitId: string, ownerId: string) {
  const approved = new Date(performance.timeOrigin - 1_000);
  const expires = new Date(Date.now() + 30 * 60_000);
  const env: Record<string, string | undefined> = {
    NODE_ENV: "production", NOKMEL_DEPLOYMENT_ENV: "staging", NOKMEL_STAGING_ACCESS_ENABLED: "true",
    NOKMEL_STAGING_BROWSER_ACCESS: "app-auth", RENDER_SERVICE_ID: serviceId,
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: serviceId, NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID: serviceId,
    RENDER_GIT_COMMIT: sha, APP_ORIGIN: origin, NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: origin,
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true", NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: "direct-test",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED: "true",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT: approved.toISOString(),
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT: expires.toISOString(),
    NOKMEL_STAGING_MANAGED_STORE_ID: storeId, NOKMEL_STAGING_MANAGED_OWNER_ID: ownerId,
    NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: ownerTg, NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: buyerTg,
    NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID: permitId, TELEGRAM_MANAGED_BOTS_ENABLED: "true",
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
    NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: "9140192605:" + "A".repeat(35),
    NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: "9114498103:" + "B".repeat(35),
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: "S".repeat(43),
    NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: "M".repeat(43),
    CHANNEL_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: undefined, TELEGRAM_QUANTITY_WIDGET_ENABLED: undefined,
    TELEGRAM_STOREFRONT_MANAGER_TOKEN: undefined, TELEGRAM_MERCHANT_MANAGER_TOKEN: undefined,
    TELEGRAM_STOREFRONT_MANAGER_WEBHOOK_SECRET: undefined, TELEGRAM_MERCHANT_MANAGER_WEBHOOK_SECRET: undefined,
    NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: undefined, NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID: undefined,
    CONVERSATIONS_ENABLED: undefined,
  };
  for (const [key, val] of Object.entries(env)) vi.stubEnv(key, val);
  return {approved, expires};
}

async function fixture(options: { expiresMs?: number; operator?: boolean } = {}) {
  const [founder, owner] = await db.insert(users).values([
    { email: "founder@example.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "owner@example.test", passwordHash: "fixture" },
  ]).returning();
  const permitId = randomUUID(), connectionId = randomUUID(), botId = randomUUID();
  const enrollmentOperationId = randomUUID();
  const verified = options.operator ? await seedVerifiedFounder(db, founder) : null;
  const window = arm(permitId, owner.id);
  const active = new Date(Date.now() - 2_000), end = window.expires;
  await db.insert(stores).values({ id: storeId, name: "Synthetic perfume fixture", nameEn: "Fixture",
    status: "active", defaultLocale: "en", orderIntakeEnabled: false, createdBy: founder.id });
  await db.insert(memberships).values({ storeId, userId: owner.id, role: "owner" });
  if (verified) {
    // Use the real enrollment command and its correlated audit entry (not ad hoc audit JSON).
    await changeManagedBotEnrollment(db, verified.principal, {
      storeId, command: "approve", operationKey: enrollmentOperationId,
    });
    // Model an already completed owner proof; the actual challenge is independently covered
    // by tg-bootstrap-pre-proof.test.ts. No live Telegram traffic is involved.
    await db.update(managedBotEnrollments).set({telegramUserId:ownerTg}).where(eq(managedBotEnrollments.storeId,storeId));
  } else await db.insert(managedBotEnrollments).values({ storeId, ownerId: owner.id, approvedBy: founder.id,
    approvedAt: active, reviewedAt: active, telegramUserId: ownerTg, status: "active" });
  const [category] = await db.insert(categories).values({ storeId, slug: "perfume", nameAr: "عطر", nameEn: "Perfume" }).returning();
  const [product, alt] = await db.insert(products).values(["one", "two"].map(slug=>({
    storeId, categoryId: category.id, slug, nameAr: "عطر", nameEn: slug, publishedAt: active,
    status: "published" as const, createdBy: owner.id,
  }))).returning();
  const [sku, otherSku] = await db.insert(productSkus).values([product,alt].map(p=>({storeId,
    productId:p.id, code:p.slug, priceMinor:12500}))).returning();
  await db.insert(inventory).values([sku,otherSku].map(s=>({storeId, skuId:s.id, onHand:3})));
  const [zone] = await db.insert(storeShippingZones).values({ storeId, nameAr:"منطقة", nameEn:"Area", feeMinor:4500 }).returning();
  await db.update(stores).set({telegramDefaultZoneId:zone.id}).where(eq(stores.id,storeId));

  const child = (id: string, providerBotId: string, username: string, route: string) => ({
    id, storeId, providerBotId, botUsername:username, status:"active" as const,
    botTokenCiphertext:encryptChannelSecret(providerBotId + ":" + "C".repeat(35)),
    webhookSecretHash:hashChannelSecret(secret), webhookSecretCiphertext:encryptChannelSecret(secret),
    webhookUrl:origin + route + id + "/webhook", linkedTelegramUserId:ownerTg, linkedTelegramChatId:ownerTg,
    providerVerifiedAt:active, activatedAt:active,
  });
  const [connection] = await db.insert(channelConnections).values({ ...child(connectionId,storefrontChild,"child_sf_bot","/api/channels/telegram/"),
    linkedByUserId:owner.id, classicCommandsReady:true }).returning();
  await db.insert(notificationBots).values({ ...child(botId,merchantChild,"child_ma_bot","/api/channels/notification/telegram/"),
    createdByUserId:owner.id, generation:1, lastTestAt:active, lastTestStatus:"sent" });
  const secretHash = hashChannelSecret(secret);
  for (const [role, targetRowId, providerBotId, route] of [
    ["storefront",connectionId,storefrontChild,"/api/channels/telegram/"],
    ["merchant",botId,merchantChild,"/api/channels/notification/telegram/"],
  ] as const) {
    const webhookUrl = origin+route+targetRowId+"/webhook";
    await db.insert(providerBotClaims).values({storeId,role,targetRowId,providerBotId,claimNonce:randomUUID(),
      webhookUrl,webhookSecretHash:secretHash,leaseUntil:end,phase:"completed",allowWidgetQueries:false,
      configFingerprint:webhookConfigFingerprint({role,storeId,targetRowId,webhookUrl,webhookSecretHash:secretHash,allowWidgetQueries:false})});
  }
  const [sfAttempt, maAttempt] = await db.insert(managedBotAttempts).values([
    { purpose:"storefront" as const, managerBotId:"9140192605", childBotId:storefrontChild, suggestedUsername:"child_sf_bot" },
    { purpose:"merchant" as const, managerBotId:"9114498103", childBotId:merchantChild, suggestedUsername:"child_ma_bot" },
  ].map(a=>({...a, storeId, ownerId:owner.id, telegramUserId:ownerTg, challengeHash:randomUUID(),
    createdAt:active, expiresAt:end, provisionedAt:active}))).returning();
  const linked = {storeId, state:"confirmed" as const, expectedTelegramUserId:ownerTg, candidateTelegramUserId:ownerTg,
    candidateChatId:ownerTg, confirmedByUserId:owner.id, confirmedAt:active, expiresAt:end};
  await db.insert(channelLinkAttempts).values({...linked,connectionId,managedProvisioningId:sfAttempt.id,secretHash:randomUUID()});
  await db.insert(notificationBotAttempts).values({...linked,botId,managedProvisioningId:maAttempt.id,secretHash:randomUUID()});
  const [target] = await db.insert(notificationTargets).values({storeId,kind:"merchant",botId,generation:1,active:true}).returning();
  const [buyer] = await db.insert(channelBuyers).values({storeId, connectionId, providerBotId:storefrontChild,
    providerUserId:buyerTg, displayName:"Fixture", locale:"en"}).returning();
  await db.insert(channelBuyerSessions).values({storeId,buyerId:buyer.id,connectionId,simpleView:true,locale:"en"});
  const [cart] = await db.insert(checkoutCarts).values({storeId,buyerId:buyer.id,zoneId:zone.id,
    customerName:"Fixture",customerPhone:"+12025550100",addressText:"Synthetic address",paymentMethod:"cod"}).returning();
  await db.insert(checkoutCartItems).values({storeId,cartId:cart.id,skuId:sku.id,quantity:1,addedUnitPriceMinor:12500});
  const expires = options.expiresMs === undefined ? end : new Date(Date.now()+options.expiresMs);
  // Emulate an already separately approved operator issuance solely as the
  // owner of the disposable test DB. The application runtime must never mint.
  if (!options.operator) await db.execute(sql`INSERT INTO staging_cod_permits
    (id,store_id,owner_id,buyer_id,sku_id,zone_id,unit_price_minor,shipping_fee_minor,
     service_id,release_sha,storefront_connection_id,storefront_activated_at,notification_target_id,
     target_generation,enrollment_approved_at,approved_at,approved_by,expires_at)
    VALUES (${permitId},${storeId},${owner.id},${buyer.id},${sku.id},${zone.id},12500,4500,
      ${serviceId},${sha},${connection.id},${active.toISOString()},${target.id},1,${active.toISOString()},
      ${new Date(Math.max(window.approved.getTime(), active.getTime())).toISOString()},${founder.id},${expires.toISOString()})`);
  const scope = {storeId,buyerId:buyer.id,connectionId,providerBotId:storefrontChild,privateTelegramId:buyerTg};
  const principal: Principal = {userId:owner.id,email:owner.email,isPlatformAdmin:false,sessionId:randomUUID(),
    csrfTokenHash:"fixture",sessionExpiresAt:end};
  return { permitId, enrollmentOperationId, founderId:founder.id, scope, actor:authenticatedControlledCodActor(scope), principal, connection, sku, otherSku, cart, target, zone, buyer };
}

const confirm = (actor: unknown, quote: {checkoutKey:string;version:number}) =>
  confirmCheckout(db, actor, {checkoutKey:quote.checkoutKey,expectedVersion:quote.version});
async function outcome() {
  const [s] = await db.select().from(stores).where(eq(stores.id,storeId));
  expect(s).toMatchObject({orderIntakeEnabled:false,orderIntakeRevision:0});
  return {orders:(await db.select().from(orders)).length, lines:(await db.select().from(orderLines)).length,
    reservations:(await db.select().from(inventoryReservations)).length, receipts:(await db.select().from(notificationIntents)).length,
    events:(await db.select().from(notificationEvents)).length};
}
const empty = {orders:0,lines:0,reservations:0,receipts:0,events:0};

test("private buyer webhook reaches review and commits once with intake still closed; alert once; only cancellation is allowed after disarm", async () => {
  const f = await fixture();
  const tasks: (()=>Promise<void>)[] = [];
  let mid = 100;
  const sends = vi.fn<TelegramProvider["sendMessage"]>(async () => ({messageId:++mid}));
  const never = async (): Promise<never> => { throw new Error("unexpected mock transport operation"); };
  const provider: TelegramProvider = {
    getMe:never,getWebhookUrl:never,setWebhook:never,sendMessage:sends,
    editMessageText:async()=>{},sendPhoto:never,editMessageMedia:never,deleteMessage:async()=>{},
    downloadFile:never,answerCallbackQuery:async()=>{},
  };
  await db.update(channelBuyerSessions).set({view:"cart",navigationRevision:4,activeMessageId:100,
    activeMessageKind:"text"}).where(eq(channelBuyerSessions.buyerId,f.buyer.id));
  const click = (updateId:number, data:string, messageId:number, who="77", header=secret) => handleTelegramWebhook(db,{
    connectionId:f.connection.id, secretHeader:header, provider, appOrigin:origin,
    scheduleConversationDelivery: task => { tasks.push(task); },
    rawBody:JSON.stringify({update_id:updateId, callback_query:{id:"cb_"+updateId,
      from:{id:Number(who),is_bot:false,first_name:"fixture"},message:{message_id:messageId,chat:{id:Number(who),type:"private"}},data}}),
  });
  const start = encodeChannelCallback({action:"checkout_start",revision:4});
  await expect(click(1,start,100,buyerTg,"Y".repeat(43))).rejects.toMatchObject({code:"webhook_unauthorized"});
  expect(await click(2,start,100,"999")).toBe("ignored");
  // A historical reserved name cannot enter this COD path under a valid buyer
  // and valid secret, even with an otherwise legitimate numeric storefront ID.
  await db.update(channelConnections).set({botUsername:"NokmelNotif_BOT"}).where(eq(channelConnections.id,f.connection.id));
  expect(await click(300,start,100)).toBe("ignored");
  expect(await db.select({id:checkoutQuotes.id}).from(checkoutQuotes)).toHaveLength(0);
  expect(await outcome()).toEqual(empty);
  await db.update(channelConnections).set({botUsername:f.connection.botUsername}).where(eq(channelConnections.id,f.connection.id));
  expect(await click(3,start,100)).toBe("processed");
  const [session] = await db.select().from(channelBuyerSessions).where(eq(channelBuyerSessions.buyerId,f.buyer.id));
  expect(session).toMatchObject({checkoutStep:"review",view:"checkout"});
  const [q] = await db.select().from(checkoutQuotes).where(eq(checkoutQuotes.id,session.checkoutQuoteId!));
  expect(q).toMatchObject({paymentMethod:"cod",subtotalMinor:12500,shippingFeeMinor:4500,totalMinor:17000});
  expect(await outcome()).toEqual(empty);
  const data = encodeChannelCallback({action:"confirm_cod",revision:session.navigationRevision,key:q.checkoutKey,version:q.version});
  const msg = session.activeMessageId!;
  expect(await click(4,data,msg)).toBe("processed");
  expect(await click(4,data,msg)).toBe("duplicate");
  // A second distinct update can retry the same confirmation. Neither checkout nor
  // the post-commit scheduler may allocate a second order/event/delivery.
  expect(await click(5,data,msg)).toBe("processed");
  expect(tasks.length).toBeGreaterThan(0);
  await Promise.all(tasks.map(t=>t()));
  const [o] = await db.select().from(orders);
  expect(await outcome()).toEqual({orders:1,lines:1,reservations:1,receipts:1,events:1});
  expect(o).toMatchObject({storeId,buyerId:f.buyer.id,paymentStatus:"cod_pending",fulfillmentStatus:"pending",totalMinor:17000});
  const [event] = await db.select().from(notificationEvents);
  expect(event).toMatchObject({status:"sent",eventType:"order.placed",targetId:f.target.id,targetGeneration:1,aggregateId:o.id,attempts:1});
  const merchantAlerts = sends.mock.calls.filter(([x])=>x.chatId===ownerTg);
  expect(merchantAlerts).toHaveLength(1);
  expect(merchantAlerts[0][0].token.split(":")[0]).toBe(merchantChild);
  expect(sends.mock.calls.every(([x])=>x.token.split(":")[0] === (x.chatId===ownerTg ? merchantChild : storefrontChild))).toBe(true);
  expect(merchantAlerts[0][0].text).toContain(o.orderNumber);
  expect((await db.select().from(orderLines))[0]).toMatchObject({orderId:o.id,skuId:f.sku.id,quantity:1});
  expect((await db.select().from(inventoryReservations))[0]).toMatchObject({orderId:o.id,status:"active",quantity:1});

  vi.stubEnv("NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID", undefined);
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT",new Date(Date.now()-1_000).toISOString());
  const cmd=(command:string)=>executeOrderCommand(db,f.principal,{storeId,orderId:o.id,command,
    expectedVersion:o.revision,operationKey:randomUUID(),source:"merchant_dashboard",reason:"End of isolated QA test"});
  // "accept" would normally be valid for a pending COD purchase. Reject it
  // as well as downstream money/fulfillment actions even after env removal.
  for (const command of ["accept","prepare","ship","deliver","collect","cod_follow_up","return_stock"]) {
    await expect(cmd(command)).rejects.toThrow();
  }
  expect((await cmd("cancel")).order).toMatchObject({fulfillmentStatus:"cancelled",paymentStatus:"cod_cancelled"});
  expect((await db.select().from(inventoryReservations))[0]).toMatchObject({orderId:o.id,status:"released"});
  expect((await db.select().from(inventory).where(eq(inventory.skuId,f.sku.id)))[0].onHand).toBe(3);
  const [permit] = await db.execute<{ consumed_order_id:string; bound_quote_id:string }>(sql`
    select consumed_order_id,bound_quote_id from staging_cod_permits where id=${f.permitId}`);
  expect(permit).toMatchObject({consumed_order_id:o.id,bound_quote_id:q.id});
  arm(f.permitId,f.principal.userId);
  await expect(confirm(f.actor,q)).rejects.toThrow();
  await expect(prepareCheckoutQuote(db,f.actor)).rejects.toThrow();
  expect(await outcome()).toEqual({orders:1,lines:1,reservations:1,receipts:1,events:1});
});

test("parallel quotes bind one identity; distinct valid keys, replay and overlapping confirmations spend at most once", async () => {
  const f=await fixture();
  const quotes=await Promise.allSettled([prepareCheckoutQuote(db,f.actor),prepareCheckoutQuote(db,f.actor)]);
  const successful=quotes.flatMap(x=>x.status==="fulfilled"?[x.value]:[]);
  expect(successful.length).toBeGreaterThan(0);
  expect(new Set(successful.map(q=>q.id)).size).toBe(1);
  const q=successful[0];
  // A fully shaped second quote represents a distinct preexisting client key,
  // not a malformed nonce. No "same idempotency key" assumption may be needed.
  const [other]=await db.insert(checkoutQuotes).values({...q,id:randomUUID(),checkoutKey:"x".repeat(24),
    version:q.version+1,status:"pending",orderId:null,confirmedAt:null}).returning();
  const results=await Promise.allSettled([confirm(f.actor,other),confirm(f.actor,q),confirm(f.actor,q)]);
  expect(results[0].status).toBe("rejected");
  expect(results.slice(1).filter(r=>r.status==="fulfilled")).toHaveLength(2);
  const accepted=results.flatMap(x=>x.status==="fulfilled"?[x.value]:[]);
  expect(accepted.filter(x=>!x.replayed)).toHaveLength(1);
  expect(new Set(accepted.map(x=>x.order.id)).size).toBe(1);
  expect(await outcome()).toEqual({orders:1,lines:1,reservations:1,receipts:1,events:1});
});

test("unproven actor, wrong store/child/receiver/environment, SKU, quantity, price, fee or payment method cannot quote", async () => {
  const f=await fixture();
  const denied=async (actor:unknown=f.actor)=>{await expect(prepareCheckoutQuote(db,actor)).rejects.toThrow();};
  await denied({...f.scope}); // Same visible fields, no server-side provenance.
  await denied({buyerId:f.buyer.id,storeId});
  for (const invalid of [{privateTelegramId:ownerTg},{privateTelegramId:"98"},{providerBotId:merchantChild},
    {connectionId:randomUUID()},{buyerId:randomUUID()},{storeId:randomUUID()}]) {
    await expect(Promise.resolve().then(()=>prepareCheckoutQuote(db,authenticatedControlledCodActor({...f.scope,...invalid})))).rejects.toThrow();
  }
  for(const [key,invalid] of [["RENDER_GIT_COMMIT","c".repeat(40)],["RENDER_SERVICE_ID","srv-other"],
    ["NOKMEL_DEPLOYMENT_ENV","production"],["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE","relay"],
    ["NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID",randomUUID()]]){
    const original=process.env[key];vi.stubEnv(key,invalid);await denied();vi.stubEnv(key,original);
  }
  await db.update(checkoutCartItems).set({quantity:2}).where(eq(checkoutCartItems.cartId,f.cart.id));await denied();
  await db.update(checkoutCartItems).set({quantity:1,skuId:f.otherSku.id}).where(eq(checkoutCartItems.cartId,f.cart.id));await denied();
  await db.update(checkoutCartItems).set({skuId:f.sku.id}).where(eq(checkoutCartItems.cartId,f.cart.id));
  await db.update(productSkus).set({priceMinor:12501}).where(eq(productSkus.id,f.sku.id));await denied();
  await db.update(productSkus).set({priceMinor:12500}).where(eq(productSkus.id,f.sku.id));
  await db.update(storeShippingZones).set({feeMinor:4501}).where(eq(storeShippingZones.id,f.zone.id));await denied();
  await db.update(storeShippingZones).set({feeMinor:4500}).where(eq(storeShippingZones.id,f.zone.id));
  await db.update(checkoutCarts).set({paymentMethod:"manual_wallet"}).where(eq(checkoutCarts.id,f.cart.id));await denied();
  await db.update(checkoutCarts).set({paymentMethod:"cod"}).where(eq(checkoutCarts.id,f.cart.id));
  await db.update(providerBotClaims).set({phase:"uncertain",unresolvedExternalEffect:true}).where(eq(providerBotClaims.providerBotId,storefrontChild));await denied();
  await db.update(providerBotClaims).set({phase:"completed",unresolvedExternalEffect:false}).where(eq(providerBotClaims.providerBotId,storefrontChild));
  await db.update(notificationTargets).set({active:false}).where(eq(notificationTargets.id,f.target.id));await denied();
  expect(await outcome()).toEqual(empty);
  expect(await db.select().from(checkoutQuotes)).toHaveLength(0);
  const [permit]=await db.execute(sql`select bound_quote_id,consumed_order_id from staging_cod_permits where id=${f.permitId}`);
  expect(permit).toMatchObject({bound_quote_id:null,consumed_order_id:null});
});

test("confirm revalidates target, stock and enrollment after quote; a rolled-back transaction does not spend its permit", async () => {
  const f=await fixture(), q=await prepareCheckoutQuote(db,f.actor);
  await db.update(checkoutCarts).set({paymentMethod:"manual_wallet"}).where(eq(checkoutCarts.id,f.cart.id));
  await expect(confirm(f.actor,q)).rejects.toThrow();
  await db.update(checkoutCarts).set({paymentMethod:"cod"}).where(eq(checkoutCarts.id,f.cart.id));
  await db.update(notificationTargets).set({generation:2}).where(eq(notificationTargets.id,f.target.id));
  await expect(confirm(f.actor,q)).rejects.toThrow();
  await db.update(notificationTargets).set({generation:1}).where(eq(notificationTargets.id,f.target.id));
  await db.update(inventory).set({onHand:0}).where(eq(inventory.skuId,f.sku.id));
  await expect(confirm(f.actor,q)).rejects.toThrow();
  await db.update(inventory).set({onHand:3}).where(eq(inventory.skuId,f.sku.id));
  const [enr]=await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId,storeId));
  await db.update(managedBotEnrollments).set({approvedAt:new Date(enr.approvedAt.getTime()+1)}).where(eq(managedBotEnrollments.storeId,storeId));
  await expect(confirm(f.actor,q)).rejects.toThrow();
  await db.update(managedBotEnrollments).set({approvedAt:enr.approvedAt}).where(eq(managedBotEnrollments.storeId,storeId));
  const rollback=new Error("caller aborted transaction");
  await expect(db.transaction(async tx=>{
    await confirmCheckoutTx(tx,f.actor,{checkoutKey:q.checkoutKey,expectedVersion:q.version});
    throw rollback;
  })).rejects.toBe(rollback);
  expect(await outcome()).toEqual(empty);
  const [permit]=await db.execute(sql`select bound_quote_id,consumed_order_id from staging_cod_permits where id=${f.permitId}`);
  expect(permit).toMatchObject({bound_quote_id:q.id,consumed_order_id:null});
  expect((await confirm(f.actor,q)).replayed).toBe(false);
});

test("a permit revoked by the lock holder cannot be confirmed by the competing buyer transaction", async () => {
  const f=await fixture(), q=await prepareCheckoutQuote(db,f.actor);
  let locked!:()=>void, release!:()=>void;
  const gotLock=new Promise<void>(resolve=>{locked=resolve;});
  const commit=new Promise<void>(resolve=>{release=resolve;});
  const revoker=db.transaction(async tx=>{
    await tx.execute(sql`update staging_cod_permits set revoked_at=clock_timestamp() where id=${f.permitId}`);
    locked();await commit;
  });
  await Promise.race([gotLock,revoker]);
  const confirmer=confirm(f.actor,q);
  try { release();await revoker;await expect(confirmer).rejects.toThrow(); } finally { release(); }
  expect(await outcome()).toEqual(empty);
});

test("database time wins: an expired permit cannot be spent with a caller-supplied past clock", async () => {
  const f=await fixture({expiresMs:2200}), q=await prepareCheckoutQuote(db,f.actor);
  // Wait according to the database clock rather than freezing JS time; permit
  // expiry must still hold even for a stale timestamp supplied by the caller.
  await db.execute(sql`select pg_sleep(greatest(0,extract(epoch from expires_at-clock_timestamp()) + 0.03)::float8)
    from staging_cod_permits where id=${f.permitId}`);
  await expect(confirmCheckout(db,f.actor,{checkoutKey:q.checkoutKey,expectedVersion:q.version,now:q.createdAt})).rejects.toThrow();
  expect(await outcome()).toEqual(empty);
});

test("the bound private review needs current scope; old or replaced bindings do not send an alert", async () => {
  const f = await fixture(), q = await prepareCheckoutQuote(db, f.actor);
  expect(await visibleControlledReview(db, f.scope, q)).toBe(true);
  await db.update(channelConnections).set({botUsername:"NokmelNotif_BOT"}).where(eq(channelConnections.id,f.connection.id));
  expect(await visibleControlledReview(db, f.scope, q)).toBe(false);
  await expect(confirm(f.actor,q)).rejects.toThrow();
  expect(await outcome()).toEqual(empty);
  await db.update(channelConnections).set({botUsername:f.connection.botUsername}).where(eq(channelConnections.id,f.connection.id));
  expect(await visibleControlledReview(db, f.scope, q)).toBe(true);
  expect(await visibleControlledReview(db, undefined, q)).toBe(false);
  expect(await visibleControlledReview(db, { ...f.scope, privateTelegramId: ownerTg }, q)).toBe(false);
  expect(await visibleControlledReview(db, { ...f.scope, connectionId: randomUUID() }, q)).toBe(false);
  await db.update(notificationTargets).set({active:false}).where(eq(notificationTargets.id,f.target.id));
  expect(await visibleControlledReview(db, f.scope, q)).toBe(false);
  await db.update(notificationTargets).set({active:true}).where(eq(notificationTargets.id,f.target.id));
  const {order} = await confirm(f.actor,q);
  expect(await visibleControlledReview(db, f.scope, q)).toBe(false);
  expect(await controlledAlertAllowed(db,storeId,order.id,f.connection.id,f.target.id,1)).toBe(true);
  await db.update(channelConnections).set({botUsername:"NokmelNotif_BOT"}).where(eq(channelConnections.id,f.connection.id));
  expect(await controlledAlertAllowed(db,storeId,order.id,f.connection.id,f.target.id,1)).toBe(false);
  await db.update(channelConnections).set({botUsername:f.connection.botUsername}).where(eq(channelConnections.id,f.connection.id));
  await db.update(notificationBots).set({botUsername:"NokmelXyz_BOT"}).where(eq(notificationBots.id,f.target.botId!));
  expect(await controlledAlertAllowed(db,storeId,order.id,f.connection.id,f.target.id,1)).toBe(false);
  await db.update(notificationBots).set({botUsername:"child_ma_bot"}).where(eq(notificationBots.id,f.target.botId!));
  expect(await controlledAlertAllowed(db,storeId,order.id,f.connection.id,f.target.id,1)).toBe(true);
  const send = vi.fn(async () => ({ outcome:"sent" as const, providerMessageId:999 }));
  const batch = await dispatchAllNotifications(db, { now:new Date(), transport:{ deliverMerchant:send, deliverBuyer:send } });
  expect(batch).toMatchObject({eventsExamined:0, intentsExamined:0});
  expect(send).not.toHaveBeenCalled();
  expect(await controlledAlertAllowed(db,storeId,order.id,randomUUID(),f.target.id,1)).toBe(false);
  expect(await controlledAlertAllowed(db,storeId,order.id,f.connection.id,f.target.id,2)).toBe(false);
  expect(await controlledAlertAllowed(db,storeId,randomUUID(),f.connection.id)).toBe(false);
  await db.execute(sql`update public.staging_cod_permits set revoked_at=clock_timestamp() where id=${f.permitId}::uuid`);
  expect(await controlledAlertAllowed(db,storeId,order.id,f.connection.id,f.target.id,1)).toBe(false);
  vi.stubEnv("NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID",undefined);
  expect(await controlledAlertAllowed(db,storeId,order.id,f.connection.id,f.target.id,1)).toBe(false);
  expect(historicalCodScope(storeId)).toBe(true);
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV","production");
  expect(historicalCodScope(storeId)).toBe(false);
});

test("removing selector hides the pending bound review with optional delivery off", async () => {
  const f = await fixture(), q = await prepareCheckoutQuote(db,f.actor);
  const [session] = await db.update(channelBuyerSessions)
    .set({ view:"checkout", checkoutStep:"review", checkoutQuoteId:q.id })
    .where(eq(channelBuyerSessions.buyerId,f.buyer.id)).returning();
  const storefront = await getPublicStorefront(db,storeId);
  vi.stubEnv("NOKMEL_STAGING_OPTIONAL_DELIVERY_AREA",undefined);
  const review = async () => (await loadChannelView(db,storefront,session,undefined,f.scope)).view;
  expect(await review()).toMatchObject({kind:"checkout",quote:{id:q.id,checkoutKey:q.checkoutKey}});
  vi.stubEnv("NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID",undefined);
  expect(await review()).toMatchObject({kind:"checkout",quote:null});
  await expect(confirm(f.actor,q)).rejects.toThrow();
  expect(await outcome()).toEqual(empty);
});

test.skipIf(!operatorJob)(operatorTest, async () => {
  const role = "nokmel_stage_cod_operator", canonical = "nokmel_staging_clean";
  const fn = "nokmel_private.stage_cod_operator(text,jsonb,text)", qrole = '"' + role + '"';
  if (!isolated || isolated.name !== canonical) throw new Error("private PG18 operator fixture required");
  const endpoint = new URL(isolated.url), password = randomUUID();
  expect([endpoint.hostname, endpoint.username, endpoint.pathname]).toEqual(["127.0.0.1", "nokmel_migrator", "/" + canonical]);
  const f = await fixture({operator:true});
  const opAdmin = postgres(endpoint.toString(), {max:1, ssl:false, prepare:false});
  let restricted: ReturnType<typeof postgres> | undefined;
  try {
    const [identity] = await opAdmin`select current_database() as db,session_user as who,
      current_setting('server_version_num')::int / 10000 as major`;
    expect(identity).toEqual({db:canonical,who:"nokmel_migrator",major:18});
    expect(await opAdmin`select datname from pg_database order by datname`).toEqual(
      [canonical,"postgres","template0","template1"].map(datname => ({datname})));
    expect(await opAdmin`select oid from pg_roles where rolname=${role}`).toHaveLength(0);
    const validUntil = new Date(Date.now()+180_000).toISOString();
    await opAdmin.unsafe("CREATE ROLE "+qrole+" LOGIN NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3 VALID UNTIL '"+validUntil+"' PASSWORD '"+password+"'");
    // Strict zero-edge fixture, not a bypass or altered version of the operator function.
    // All four database ACLs belong exclusively to the new loopback server; even the
    // closed template must not have latent privileges. No shared service is touched.
    for (const name of [canonical, "postgres", "template0", "template1"])
      await opAdmin.unsafe('REVOKE ALL ON DATABASE "'+name+'" FROM PUBLIC');
    await opAdmin.unsafe('GRANT CONNECT ON DATABASE "'+canonical+'" TO '+qrole);
    await opAdmin.unsafe("REVOKE ALL ON SCHEMA public FROM PUBLIC");
    // This target is ours: remove PUBLIC creation rights on large objects so the
    // positive fixture models an EXECUTE-only capability; never alter a hosted DB.
    await opAdmin.unsafe("REVOKE EXECUTE ON FUNCTION pg_catalog.lo_create(oid), pg_catalog.lo_creat(integer), pg_catalog.lo_from_bytea(oid,bytea), pg_catalog.lo_import(text), pg_catalog.lo_import(text,oid) FROM PUBLIC");
    await opAdmin.unsafe("GRANT USAGE ON SCHEMA nokmel_private TO "+qrole);
    await opAdmin.unsafe("GRANT EXECUTE ON FUNCTION "+fn+" TO "+qrole);
    endpoint.username=role;endpoint.password=password;
    restricted=postgres(endpoint.toString(),{max:1,ssl:false,prepare:false});
    const opDb=restricted;
    type Manifest=Record<string,string|number>;
    type Result={state:string;digest:string};
    const invoke=async(mode:"plan-issue"|"issue"|"plan-revoke"|"revoke", spec:Manifest,digest:string|null=null,
      options=mode.startsWith("plan-")?"isolation level serializable read only":"isolation level serializable read write") =>
      opDb.begin(options, async tx=>{
        const [r]=await tx<{result:Result}[]>`select nokmel_private.stage_cod_operator(
          ${mode}::text,${tx.json(spec)}::jsonb,${digest}::text) as result`;
        return r.result;
      });
    // Even the DB-owning fixture identity may not use the operator entrypoint.
    await expect(opAdmin.begin("isolation level serializable read only", tx =>
      tx`select nokmel_private.stage_cod_operator('plan-issue','{}'::jsonb,null)`))
      .rejects.toMatchObject({code:"42501"});
    await expect(opDb.unsafe("select id from public.staging_cod_permits limit 1")).rejects.toMatchObject({code:"42501"});
    await expect(opDb.unsafe("insert into public.staging_cod_permits default values")).rejects.toMatchObject({code:"42501"});
    await expect(opDb.unsafe("create temporary table cod_extra_priv(id integer)")).rejects.toMatchObject({code:"42501"});
    const approvalTime=new Date(Date.now()-1000).toISOString();
    const expires=new Date(Date.now()+5000).toISOString();
    const common={id:f.permitId,store_id:storeId,service_id:serviceId,release_sha:sha,current_sha:sha};
    const spec={...common,owner_id:f.principal.userId,approved_by:f.founderId,sku_id:f.sku.id,zone_id:f.zone.id,
      unit_price_minor:12500,shipping_fee_minor:4500,owner_telegram_id:ownerTg,buyer_telegram_id:buyerTg,
      enrollment_operation_id:f.enrollmentOperationId,approved_at:approvalTime,expires_at:expires};
    // The separately approved Free executor must not turn a successful managed enrollment
    // or its previous exact plan into current Founder step-up. Only this owned CI server is changed.
    // Give this separate proof manifest a fresh window; the original short expiry exercise
    // starts afterwards. Never read token hashes, factors, seed ciphertext or session cookies.
    const mfaSpec={...spec,expires_at:new Date(Date.now()+60_000).toISOString()};
    const trustedPlan=await invoke("plan-issue",mfaSpec);
    expect(trustedPlan.state).toBe("issue");
    // Exercise the new database-side guard directly, not just the CLI. A grant
    // on a closed template still counts; a pre-approved digest cannot override drift.
    await opAdmin.unsafe("GRANT TEMP ON DATABASE template0 TO "+qrole);
    try {
      await expect(invoke("issue",mfaSpec,trustedPlan.digest)).rejects.toMatchObject({code:"42501"});
      expect(await opAdmin`select id from public.staging_cod_permits`).toHaveLength(0);
    } finally { await opAdmin.unsafe("REVOKE TEMP ON DATABASE template0 FROM "+qrole); }
    expect(await invoke("plan-issue",mfaSpec)).toEqual(trustedPlan);
    const existing=await opAdmin`select id,mfa_generation::text as gen,mfa_verified_at::text as stepped
      from public.sessions where user_id=${f.founderId} and revoked_at is null`;
    expect(existing).toHaveLength(1);
    const enrolled=existing[0];
    const requireEvidence=()=>expect(invoke("issue",mfaSpec,trustedPlan.digest))
      .rejects.toMatchObject({code:"P0001",message:"Missing existing Founder evidence"});
    await expect(invoke("plan-issue",{...mfaSpec,approved_by:f.principal.userId}))
      .rejects.toMatchObject({code:"P0001",message:"Missing existing Founder evidence"});
    try {
      await opAdmin`update public.sessions set mfa_generation=null,mfa_verified_at=null where id=${enrolled.id}`;
      await requireEvidence();
      await opAdmin`update public.sessions set mfa_generation=${enrolled.gen}::uuid,
        mfa_verified_at=clock_timestamp()-interval '6 minutes' where id=${enrolled.id}`;
      await requireEvidence();
      // Current verification timestamp under a different factor generation is not proof.
      await opAdmin`update public.sessions set mfa_generation=${randomUUID()}::uuid,
        mfa_verified_at=clock_timestamp() where id=${enrolled.id}`;
      await requireEvidence();
    } finally {
      await opAdmin`update public.sessions set mfa_generation=${enrolled.gen}::uuid,
        mfa_verified_at=${enrolled.stepped}::timestamptz where id=${enrolled.id}`;
    }
    expect(await invoke("plan-issue",mfaSpec)).toEqual(trustedPlan);
    expect(await opAdmin`select id from public.staging_cod_permits`).toHaveLength(0);
    spec.expires_at=new Date(Date.now()+5000).toISOString();
    await expect(invoke("plan-issue",{...spec,current_sha:"c".repeat(40)})).rejects.toThrow();
    await expect(invoke("plan-issue",{...spec,enrollment_operation_id:randomUUID()})).rejects.toThrow();
    await expect(invoke("plan-issue",spec,null,"isolation level serializable read write")).rejects.toThrow();
    // Effective privilege drift is rejected inside the privileged function itself.
    await opAdmin.unsafe("GRANT SELECT ON TABLE public.stores TO "+qrole);
    await expect(invoke("plan-issue",spec)).rejects.toMatchObject({code:"42501"});
    await opAdmin.unsafe("REVOKE SELECT ON TABLE public.stores FROM "+qrole);

    await opAdmin`update public.channel_connections set bot_username='NokmelNotif_BOT' where id=${f.connection.id}`;
    await expect(invoke("plan-issue",spec)).rejects.toThrow();
    expect(await opAdmin`select id from public.staging_cod_permits`).toHaveLength(0);
    await opAdmin`update public.channel_connections set bot_username=${f.connection.botUsername} where id=${f.connection.id}`;
    const first=await invoke("plan-issue",spec);
    expect(first).toEqual({state:"issue",digest:expect.stringMatching(/^[0-9a-f]{64}$/)});
    expect(await opAdmin`select id from public.staging_cod_permits`).toHaveLength(0);
    // A reviewed plan must be pinned not just to manifest text but to the
    // live relationship snapshot, e.g. a real changed zone revision.
    await opAdmin`update public.store_shipping_zones set revision=revision+1 where id=${f.zone.id}`;
    await expect(invoke("issue",spec,first.digest)).rejects.toThrow();
    expect(await opAdmin`select id from public.staging_cod_permits`).toHaveLength(0);
    const second=await invoke("plan-issue",spec);
    expect(second.digest).not.toBe(first.digest);
    expect(await invoke("issue",spec,second.digest)).toEqual({state:"issued",digest:second.digest});
    expect(await invoke("issue",spec,second.digest)).toEqual({state:"already_issued",digest:second.digest});
    expect(await opAdmin`select id,store_id,buyer_id,sku_id,notification_target_id,bound_quote_id,consumed_order_id
      from public.staging_cod_permits`).toEqual([{id:f.permitId,store_id:storeId,buyer_id:f.buyer.id,
        sku_id:f.sku.id,notification_target_id:f.target.id,bound_quote_id:null,consumed_order_id:null}]);
    // No externally issued grant: this test uses entirely synthetic pins and no provider.
    expect(await opAdmin`select s.order_intake_enabled, (select count(*)::int from public.orders) as orders from public.stores s where id=${storeId}`)
      .toEqual([{order_intake_enabled:false,orders:0}]);
    await opAdmin`update public.notification_targets set active=false where id=${f.target.id}`;
    await opAdmin`select pg_sleep(greatest(0, extract(epoch from expires_at-clock_timestamp()) + 0.03)::float8)
      from public.staging_cod_permits`;
    const revoke={...common,current_sha:"d".repeat(40)};
    const removal=await invoke("plan-revoke",revoke);
    expect(removal).toEqual({state:"revoke",digest:expect.stringMatching(/^[0-9a-f]{64}$/)});
    await expect(invoke("revoke",revoke,second.digest)).rejects.toThrow();
    expect(await invoke("revoke",revoke,removal.digest)).toEqual({state:"revoked",digest:removal.digest});
    expect(await invoke("plan-revoke",revoke)).toEqual({state:"already_revoked",digest:removal.digest});
    expect(await opAdmin`select revoked_at is not null as revoked,consumed_order_id from public.staging_cod_permits`)
      .toEqual([{revoked:true,consumed_order_id:null}]);
    expect(await opAdmin`select s.order_intake_enabled, (select count(*)::int from public.orders) as orders from public.stores s where id=${storeId}`)
      .toEqual([{order_intake_enabled:false,orders:0}]);
  } finally {
    try { await restricted?.end(); } finally { await opAdmin.end(); }
  }
}, 60_000);
