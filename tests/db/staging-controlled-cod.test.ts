import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  categories, channelBuyers, channelBuyerSessions, channelConnections, channelLinkAttempts,
  checkoutCartItems, checkoutCarts, checkoutQuotes, inventory, inventoryReservations, managedBotAttempts,
  managedBotEnrollments, memberships, notificationBotAttempts, notificationBots, notificationEvents,
  notificationIntents, notificationTargets, orderLines, orders, products, productSkus, stores, storeShippingZones, users,
} from "@/db/schema";
import type { Database } from "@/db/types";
import { confirmCheckout, confirmCheckoutTx, prepareCheckoutQuote } from "@/modules/checkout";
import { authenticatedControlledCodActor, visibleControlledReview, controlledAlertAllowed } from "@/modules/channels/controlled-cod-witness";
import { historicalCodScope } from "@/modules/controlled-cod";
import { handleTelegramWebhook } from "@/modules/channels/webhook";
import { encodeChannelCallback } from "@/modules/channels/validation";
import { encryptChannelSecret, hashChannelSecret } from "@/modules/channels/secret-box";
import type { TelegramProvider } from "@/modules/channels/telegram-provider";
import { dispatchAllNotifications } from "@/modules/notifications";
import { executeOrderCommand } from "@/modules/orders";
import type { Principal } from "@/modules/identity";
import { createDisposableDatabase, openDatabase, type DisposableDatabase } from "./support";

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
let isolated: DisposableDatabase, db: Database, close: () => Promise<void>;
beforeEach(async () => {
  isolated = await createDisposableDatabase("controlled_cod");
  ({ db, close } = openDatabase(isolated.url));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await close?.();
  await isolated?.drop();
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
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "stagesales_bot",
    NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "stageassistant_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: "10001:" + "A".repeat(35),
    NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: "10002:" + "B".repeat(35),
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

async function fixture(options: { expiresMs?: number } = {}) {
  const [founder, owner] = await db.insert(users).values([
    { email: "founder@example.test", passwordHash: "fixture", isPlatformAdmin: true },
    { email: "owner@example.test", passwordHash: "fixture" },
  ]).returning();
  const permitId = randomUUID(), connectionId = randomUUID(), botId = randomUUID();
  const window = arm(permitId, owner.id);
  const active = new Date(Date.now() - 2_000), end = window.expires;
  await db.insert(stores).values({ id: storeId, name: "Synthetic perfume fixture", nameEn: "Fixture",
    status: "active", defaultLocale: "en", orderIntakeEnabled: false, createdBy: founder.id });
  await db.insert(memberships).values({ storeId, userId: owner.id, role: "owner" });
  await db.insert(managedBotEnrollments).values({ storeId, ownerId: owner.id, approvedBy: founder.id,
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
  const [sfAttempt, maAttempt] = await db.insert(managedBotAttempts).values([
    { purpose:"storefront" as const, managerBotId:"10001", childBotId:storefrontChild, suggestedUsername:"child_sf_bot" },
    { purpose:"merchant" as const, managerBotId:"10002", childBotId:merchantChild, suggestedUsername:"child_ma_bot" },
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
  await db.execute(sql`INSERT INTO staging_cod_permits
    (id,store_id,owner_id,buyer_id,sku_id,zone_id,unit_price_minor,shipping_fee_minor,
     service_id,release_sha,storefront_connection_id,storefront_activated_at,notification_target_id,
     target_generation,enrollment_approved_at,approved_at,approved_by,expires_at)
    VALUES (${permitId},${storeId},${owner.id},${buyer.id},${sku.id},${zone.id},12500,4500,
      ${serviceId},${sha},${connection.id},${active.toISOString()},${target.id},1,${active.toISOString()},
      ${new Date(Math.max(window.approved.getTime(), active.getTime())).toISOString()},${founder.id},${expires.toISOString()})`);
  const scope = {storeId,buyerId:buyer.id,connectionId,providerBotId:storefrontChild,privateTelegramId:buyerTg};
  const principal: Principal = {userId:owner.id,email:owner.email,isPlatformAdmin:false,sessionId:randomUUID(),
    csrfTokenHash:"fixture",sessionExpiresAt:end};
  return { permitId, scope, actor:authenticatedControlledCodActor(scope), principal, connection, sku, otherSku, cart, target, zone, buyer };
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
  await db.update(notificationTargets).set({active:false}).where(eq(notificationTargets.id,f.target.id));await denied();
  expect(await outcome()).toEqual(empty);
  expect(await db.select().from(checkoutQuotes)).toHaveLength(0);
  const [permit]=await db.execute(sql`select bound_quote_id,consumed_order_id from staging_cod_permits where id=${f.permitId}`);
  expect(permit).toMatchObject({bound_quote_id:null,consumed_order_id:null});
});

test("confirm revalidates target, stock and enrollment after quote; a rolled-back transaction does not spend its permit", async () => {
  const f=await fixture(), q=await prepareCheckoutQuote(db,f.actor);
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
  expect(await visibleControlledReview(db, undefined, q)).toBe(false);
  expect(await visibleControlledReview(db, { ...f.scope, privateTelegramId: ownerTg }, q)).toBe(false);
  expect(await visibleControlledReview(db, { ...f.scope, connectionId: randomUUID() }, q)).toBe(false);
  await db.update(notificationTargets).set({active:false}).where(eq(notificationTargets.id,f.target.id));
  expect(await visibleControlledReview(db, f.scope, q)).toBe(false);
  await db.update(notificationTargets).set({active:true}).where(eq(notificationTargets.id,f.target.id));
  const {order} = await confirm(f.actor,q);
  expect(await visibleControlledReview(db, f.scope, q)).toBe(false);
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
