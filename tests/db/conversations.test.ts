import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import {
  categories, channelBuyers, channelConnections, checkoutCarts, checkoutQuotes, conversationDeliveries,
  conversationMessages, conversationSources, conversationTelegramMappings, conversations,
  inventory, memberships, orders, products, productSkus, stores, storeShippingZones, users,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  CONVERSATION_DELIVERY_LEASE_MS, CONVERSATION_MESSAGES_PER_MINUTE, appendReply,
  claimConversationDeliveries, completeConversationDelivery, getConversation, listInbox, listMessages,
  openOrReuseAndAppend, setConversationStatus, startConversationDelivery,
  type ConversationActor, type ConversationContext, type ConversationSource, type ConversationWritePorts,
} from "../../src/modules/conversations";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

type Buyer = Extract<ConversationActor, { role: "buyer" }>;
type Merchant = Extract<ConversationActor, { role: "merchant" }>;
let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("conversations");
  ({ db, close } = openDatabase(disposable.url));
});

afterAll(async () => {
  await close?.();
  await disposable?.drop();
});

beforeEach(async () => truncateIdentityTables(db));

async function fixture() {
  const unique = randomUUID();
  const [owner] = await db.insert(users).values({ email: `${unique}@example.test`, passwordHash: "synthetic" }).returning();
  const [store] = await db.insert(stores).values({ name: "Synthetic shop", status: "active", createdBy: owner.id }).returning();
  const storeId = store.id;
  const [member] = await db.insert(memberships).values({ storeId, userId: owner.id, role: "owner" }).returning();
  const [connection] = await db.insert(channelConnections).values({
    storeId, providerBotId: unique, status: "active", linkedByUserId: owner.id,
    botTokenCiphertext: "fixture", webhookSecretHash: "fixture", webhookSecretCiphertext: "fixture",
    webhookUrl: "https://example.test/webhook",
  }).returning();
  const buyerRows = await db.insert(channelBuyers).values(["buyer-one", "buyer-two"].map((providerUserId) => ({
    storeId, displayName: providerUserId, connectionId: connection.id, providerBotId: unique, providerUserId,
  }))).returning();
  const merchant: Merchant = {
    role: "merchant", storeId,
    principal: {
      userId: owner.id, email: owner.email, isPlatformAdmin: false, sessionId: randomUUID(),
      csrfTokenHash: "fixture", sessionExpiresAt: new Date(Date.now() + 60_000),
    },
  };
  const [buyer, secondBuyer] = buyerRows.map(({ id }): Buyer => ({ role: "buyer", storeId, buyerId: id }));
  return { merchant, buyer, secondBuyer, storeId, connection, member, owner };
}

async function resources({ storeId, owner, buyer }: Awaited<ReturnType<typeof fixture>>) {
  const [zone] = await db.insert(storeShippingZones).values({
    storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 20,
  }).returning();
  const [category] = await db.insert(categories).values({
    storeId, slug: "tea", nameAr: "شاي", nameEn: "Tea", enabled: true,
  }).returning();
  const [product] = await db.insert(products).values({
    storeId, categoryId: category.id, slug: "black-tea", nameAr: "شاي أسود",
    nameEn: "Black tea", status: "published", createdBy: owner.id,
  }).returning();
  const [sku] = await db.insert(productSkus).values({
    storeId, productId: product.id, code: "fixture", priceMinor: 100,
  }).returning();
  await db.insert(inventory).values({ storeId, skuId: sku.id, onHand: 8 });
  const personal = { customerName: "Customer Name", customerPhone: "+201000000001", addressText: "Private address" };
  const [cart] = await db.insert(checkoutCarts).values({ storeId, buyerId: buyer.buyerId, ...personal }).returning();
  const [quote] = await db.insert(checkoutQuotes).values({
    storeId, buyerId: buyer.buyerId, cartId: cart.id, cartRevision: 0,
    version: 1, checkoutKey: "fixture", ...personal, zoneId: zone.id,
    zoneNameAr: zone.nameAr, zoneNameEn: zone.nameEn, shippingFeeMinor: 20, subtotalMinor: 100, totalMinor: 120, lines: [],
  }).returning();
  const [order] = await db.insert(orders).values({
    storeId, buyerId: buyer.buyerId, orderNumber: "1042", quoteId: quote.id,
    quoteVersion: 1, checkoutKey: "fixture", ...personal, zoneId: zone.id,
    zoneNameAr: zone.nameAr, zoneNameEn: zone.nameEn, shippingFeeMinor: 20, subtotalMinor: 100, totalMinor: 120,
  }).returning();
  return { product, order };
}

function adapterSource(operationKey: string = randomUUID(), messageKey = operationKey): ConversationSource {
  return { kind: "adapter", namespace: "verified bot fixture", operationKey, messageKey };
}

function workspaceSource(operationKey: string = randomUUID()): ConversationSource {
  return { kind: "workspace", operationKey };
}

const authorized: ConversationWritePorts = {
  authorizeAdapter: async () => {},
  recordAdapterMessage: async () => {},
};

function open(buyer: Buyer, context: ConversationContext = { type: "store" }, source = adapterSource(),
  ports = authorized, text = "Can you help?") {
  return openOrReuseAndAppend(db, buyer, { context, text, source }, ports);
}

function reply(actor: ConversationActor, message: { conversationId: string; messageId: string }, text: string,
  source = actor.role === "merchant" ? workspaceSource() : adapterSource(),
  ports = actor.role === "merchant" ? {} : authorized) {
  return appendReply(db, actor, { conversationId: message.conversationId, parentMessageId: message.messageId, text, source }, ports);
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { release, wait };
}

test("concurrent same-context opens serialize and replay yields one message and job", async () => {
  const { buyer, merchant } = await fixture();
  const source = adapterSource();
  const [a, b, c] = await Promise.all([open(buyer, undefined, source), open(buyer), open(buyer, undefined, source)]);
  expect(a.conversationId).toBe(b.conversationId);
  expect(a.messageId).toBe(c.messageId);
  expect([a.replayed, c.replayed].sort()).toEqual([false, true]);
  expect(await db.select().from(conversations)).toHaveLength(1);
  expect(await db.select().from(conversationDeliveries)).toHaveLength(2);
  const history = await listMessages(db, buyer, { conversationId: a.conversationId });
  expect(history.items.map(({ sequence }) => sequence)).toEqual([1, 2]);
  const inbox = await listInbox(db, merchant);
  expect(inbox.waitingCount).toBe(1);
  expect(inbox.items[0].lastMessage?.delivery).toMatchObject({ status: "inbox_only", failureCode: "setup_required" });
  const merchantReply = await reply(merchant, a, "Yes");
  expect(merchantReply.sequence).toBe(3);
  expect((await listInbox(db, merchant)).waitingCount).toBe(0);
});

test("source aliases are scoped and changed body, target or physical source collide", async () => {
  const { buyer, merchant } = await fixture();
  const other = await fixture();
  const first = await open(buyer, undefined, adapterSource("update-1", "message-1"));
  expect(await open(buyer, undefined, adapterSource("update-2", "message-1"))).toMatchObject({
    messageId: first.messageId, replayed: true,
  });
  await expect(open(buyer, undefined, adapterSource("update-2", "message-2"))).rejects.toMatchObject({ reason: "source_collision" });
  await expect(open(buyer, undefined, adapterSource("update-1", "message-1"), authorized, "Changed"))
    .rejects.toMatchObject({ reason: "source_collision" });
  await expect(open(buyer, { type: "cart" }, adapterSource("update-1", "message-1")))
    .rejects.toMatchObject({ reason: "source_collision" });
  expect((await open(other.buyer, undefined, adapterSource("update-1", "message-1"))).messageId).not.toBe(first.messageId);

  const source = workspaceSource("request-1");
  const merchantReply = await reply(merchant, first, "Yes", source);
  expect(await reply(merchant, first, "Yes", source)).toMatchObject({ messageId: merchantReply.messageId, replayed: true });
  await expect(reply(merchant, first, "Yes ", source)).rejects.toMatchObject({ reason: "source_collision" });
  expect(await db.select().from(conversationMessages)).toHaveLength(3);
  expect(await db.select().from(conversationDeliveries)).toHaveLength(3);
});

test("eight messages keep immutable parents, chronology and independent buyer destinations", async () => {
  const { buyer, secondBuyer, merchant } = await fixture();
  let previous = await open(buyer);
  const original = previous;
  const interleaved = await open(secondBuyer);
  const ports: ConversationWritePorts = {
    resolveDelivery: async (_tx, input) => ({
      route: "buyer_store_bot", destinationKey: input.buyerId, activationStamp: "fixture-activation",
    }),
  };
  const expectedParents: (string | null)[] = [null];
  for (let index = 1; index < 8; index += 1) {
    const actor = index % 2 === 1 ? merchant : buyer;
    expectedParents.push(previous.messageId);
    previous = await reply(actor, previous, `Reply ${index}`, undefined, actor.role === "merchant" ? ports : authorized);
  }
  const secondReply = await reply(merchant, interleaved, "I am replying to you", undefined, ports);
  const recent = await listMessages(db, buyer, { conversationId: original.conversationId, limit: 3 });
  expect(recent.items.map((message) => message.sequence)).toEqual([6, 7, 8]);
  const earlier = await listMessages(db, buyer, { conversationId: original.conversationId, beforeSequence: recent.nextBeforeSequence! });
  expect([...earlier.items, ...recent.items].map(({ parentMessageId }) => parentMessageId)).toEqual(expectedParents);
  const jobs = await db.select().from(conversationDeliveries).where(eq(conversationDeliveries.recipientRole, "buyer"));
  expect(jobs.find(({ messageId }) => messageId === secondReply.messageId)?.destinationKey).toBe(secondBuyer.buyerId);
  expect(jobs.filter(({ messageId }) => messageId !== secondReply.messageId).every(({ destinationKey }) =>
    destinationKey === buyer.buyerId)).toBe(true);
  await expect(db.update(conversationMessages).set({ body: "changed" }).where(eq(conversationMessages.id, original.messageId)))
    .rejects.toThrow();
});

test("enforces store, buyer, parent and active write scope", async () => {
  const { buyer, secondBuyer, merchant, member, storeId, owner } = await fixture();
  const other = await fixture();
  const first = await open(buyer);
  const second = await open(secondBuyer);
  expect(await getConversation(db, secondBuyer, first.conversationId)).toBeNull();
  expect(await getConversation(db, other.merchant, first.conversationId)).toBeNull();
  await expect(listMessages(db, secondBuyer, { conversationId: first.conversationId })).rejects.toMatchObject({ code: "not_found" });
  await expect(reply(other.merchant, first, "forged")).rejects.toMatchObject({ code: "not_found" });
  await expect(reply(merchant, { ...first, messageId: second.messageId }, "forged")).rejects.toMatchObject({ code: "not_found" });
  await expect(open(buyer, undefined, adapterSource(), {})).rejects.toMatchObject({ code: "forbidden" });
  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeId));
  expect((await listInbox(db, merchant)).items).toHaveLength(2);
  await expect(reply(merchant, first, "suspended")).rejects.toMatchObject({ code: "store_suspended" });
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeId));
  await db.update(memberships).set({ status: "revoked" }).where(eq(memberships.id, member.id));
  await expect(reply(merchant, first, "revoked")).rejects.toMatchObject({ code: "membership_revoked" });
  await db.update(memberships).set({ status: "active" }).where(eq(memberships.id, member.id));
  await db.update(users).set({ status: "disabled" }).where(eq(users.id, owner.id));
  await expect(reply(merchant, first, "disabled")).rejects.toMatchObject({ code: "forbidden" });
  expect(await db.select().from(conversationDeliveries)).toHaveLength(2);
});

test("keeps product, order and cart histories separate and snapshots only safe resource fields", async () => {
  const setup = await fixture();
  const { buyer, secondBuyer, merchant } = setup;
  const other = await fixture();
  const { product, order } = await resources(setup);
  const productThread = await open(buyer, { type: "product", id: product.id });
  const orderThread = await open(buyer, { type: "order", id: order.id });
  const cartThread = await open(buyer, { type: "cart" });
  expect(new Set([productThread.conversationId, orderThread.conversationId, cartThread.conversationId]).size).toBe(3);
  const inquiry = await getConversation(db, merchant, orderThread.conversationId);
  expect(inquiry?.snapshot).toEqual({ orderNumber: "1042", totalMinor: 120, currency: "EGP" });
  expect(JSON.stringify(inquiry)).not.toMatch(/Private address|201000000001|Customer Name/);
  await expect(open(secondBuyer, { type: "order", id: order.id })).rejects.toMatchObject({ code: "not_found" });
  await expect(open(other.buyer, { type: "product", id: product.id })).rejects.toMatchObject({ code: "not_found" });
  await setConversationStatus(db, merchant, { conversationId: productThread.conversationId, expectedVersion: 1, action: "close" });
  await db.update(products).set({ status: "archived" }).where(eq(products.id, product.id));
  expect(await getConversation(db, buyer, productThread.conversationId)).toMatchObject({
    status: "closed", snapshot: { nameAr: "شاي أسود", nameEn: "Black tea", priceMinor: 100 },
  });
  await expect(open(buyer, { type: "product", id: product.id })).rejects.toMatchObject({ code: "not_found" });
  expect(await db.select().from(orders)).toEqual([order]);
});

test("close and append serialize in both orderings without losing history", async () => {
  const { buyer, merchant } = await fixture();
  const a = await open(buyer);
  const entered = gate();
  const finish = gate();
  const appendFirst = reply(buyer, a, "append first", undefined, {
    ...authorized, recordAdapterMessage: async () => { entered.release(); await finish.wait; },
  });
  await entered.wait;
  const closing = setConversationStatus(db, merchant, { conversationId: a.conversationId, expectedVersion: 1, action: "close" });
  const stale = expect(closing).rejects.toMatchObject({ reason: "stale_version" });
  finish.release();
  expect((await appendFirst).sequence).toBe(2);
  await stale;

  const b = await open(buyer, { type: "cart" });
  const checking = gate();
  const resume = gate();
  const appendSecond = reply(buyer, b, "close first", undefined, {
    ...authorized, authorizeAdapter: async () => { checking.release(); await resume.wait; },
  });
  await checking.wait;
  try {
    expect(await setConversationStatus(db, merchant, {
      conversationId: b.conversationId, expectedVersion: 1, action: "close",
    })).toMatchObject({ status: "closed", version: 2 });
  } finally {
    resume.release();
  }
  expect((await appendSecond).sequence).toBe(2);
  expect(await getConversation(db, buyer, b.conversationId)).toMatchObject({ status: "waiting_for_merchant", version: 3 });
  expect((await listMessages(db, buyer, { conversationId: b.conversationId })).items).toHaveLength(2);

  await setConversationStatus(db, merchant, { conversationId: b.conversationId, expectedVersion: 3, action: "close" });
  await expect(reply(merchant, b, "closed")).rejects.toMatchObject({ reason: "thread_closed" });
  const replacement = await open(buyer, { type: "cart" });
  await expect(reply(buyer, b, "older")).rejects.toMatchObject({
    reason: "newer_thread", replacementConversationId: replacement.conversationId,
  });
  await expect(setConversationStatus(db, merchant, {
    conversationId: b.conversationId, expectedVersion: 4, action: "reopen",
  })).rejects.toMatchObject({ reason: "newer_thread", replacementConversationId: replacement.conversationId });
});

test("inbox keyset ties do not skip rows and closed history survives administrative reopen", async () => {
  const { buyer, secondBuyer, merchant, storeId } = await fixture();
  const a = await open(buyer);
  const b = await open(secondBuyer);
  const c = await open(buyer, { type: "cart" });
  await reply(merchant, c, "seller reply");
  await setConversationStatus(db, merchant, { conversationId: c.conversationId, expectedVersion: 2, action: "close" });
  expect(await setConversationStatus(db, merchant, {
    conversationId: c.conversationId, expectedVersion: 3, action: "reopen",
  })).toMatchObject({ status: "waiting_for_buyer", version: 4 });
  await db.update(conversations).set({ lastActivityAt: new Date("2026-01-01T00:00:00.000Z") })
    .where(eq(conversations.storeId, storeId));
  const first = await listInbox(db, merchant, { limit: 1 });
  const second = await listInbox(db, merchant, { limit: 1, cursor: first.nextCursor! });
  const third = await listInbox(db, merchant, { limit: 1, cursor: second.nextCursor! });
  expect([first.items[0].id, second.items[0].id]).toEqual([a.conversationId, b.conversationId].sort().reverse());
  expect(third.items[0].id).toBe(c.conversationId);
  expect(third.nextCursor).toBeNull();
  expect((await listMessages(db, buyer, { conversationId: c.conversationId })).items).toHaveLength(2);
});

test("mapping failure rolls back message, version, source, mapping and delivery job together", async () => {
  const { buyer, connection } = await fixture();
  const a = await open(buyer);
  const source = adapterSource("retry-me", "physical");
  const insertMapping: NonNullable<ConversationWritePorts["recordAdapterMessage"]> = async (tx, message) => {
    await tx.insert(conversationTelegramMappings).values({
      storeId: buyer.storeId, conversationId: message.conversationId, messageId: message.messageId,
      storeBotConnectionId: connection.id, providerBotId: connection.providerBotId!, activationStamp: "fixture",
      telegramChatId: "100", telegramMessageId: "42", role: "buyer", direction: "inbound",
    });
  };
  await expect(reply(buyer, a, "retry", source, {
    ...authorized,
    recordAdapterMessage: async (tx, message) => {
      await insertMapping(tx, message);
      throw new Error("synthetic mapping failure");
    },
  })).rejects.toThrow("synthetic mapping failure");
  expect(await db.select().from(conversationTelegramMappings)).toHaveLength(0);
  expect(await db.select().from(conversationSources)).toHaveLength(2);
  expect(await db.select().from(conversationDeliveries)).toHaveLength(1);
  expect(await getConversation(db, buyer, a.conversationId)).toMatchObject({ version: 1 });
  const sent = await reply(buyer, a, "retry", source, { ...authorized, recordAdapterMessage: insertMapping });
  expect(sent.sequence).toBe(2);
  await expect(db.insert(conversationDeliveries).values({
    storeId: buyer.storeId, conversationId: a.conversationId, messageId: sent.messageId,
    recipientRole: "merchant", route: "dashboard", status: "inbox_only",
  })).rejects.toThrow();
});

test("claim tokens fence stale workers and expired network attempts turn unknown", async () => {
  const { buyer, merchant, storeId } = await fixture();
  const opened = await open(buyer);
  const ports: ConversationWritePorts = {
    resolveDelivery: async () => ({ route: "buyer_store_bot", destinationKey: "fixture", activationStamp: "active" }),
  };
  const firstReply = await reply(merchant, opened, "First delivery", undefined, ports);
  const t0 = new Date(Date.now() + 100);
  const [old] = await claimConversationDeliveries(db, { storeId, now: t0 });
  const t1 = new Date(t0.getTime() + CONVERSATION_DELIVERY_LEASE_MS);
  const [current] = await claimConversationDeliveries(db, { storeId, now: t1 });
  expect(old.id).toBe(current.id);
  expect(old.claimToken).not.toBe(current.claimToken);
  expect(await startConversationDelivery(db, old, async () => true, t1)).toBeNull();
  expect(await startConversationDelivery(db, current, async () => true, t1)).toMatchObject({
    text: "First delivery", parentExcerpt: "Can you help?", buyerId: buyer.buyerId,
  });
  expect(await completeConversationDelivery(db, old, { kind: "unknown" }, t1)).toBe(false);
  const t2 = new Date(t1.getTime() + CONVERSATION_DELIVERY_LEASE_MS);
  expect(await claimConversationDeliveries(db, { storeId, now: t2 })).toEqual([]);
  const [unknown] = await db.select().from(conversationDeliveries)
    .where(eq(conversationDeliveries.messageId, firstReply.messageId));
  expect(unknown).toMatchObject({ status: "unknown", failureCode: "ambiguous", attempts: 1 });
  expect(await completeConversationDelivery(db, current, { kind: "unknown" }, t2)).toBe(false);

  const secondReply = await reply(merchant, opened, "Blocked", undefined, ports);
  const [claimed] = await claimConversationDeliveries(db, { storeId, now: t2 });
  await startConversationDelivery(db, claimed, async () => true, t2);
  expect(await completeConversationDelivery(db, claimed, { kind: "definitive_failure", code: "blocked" }, t2)).toBe(true);
  const [failed] = await db.select().from(conversationDeliveries)
    .where(and(eq(conversationDeliveries.storeId, storeId), eq(conversationDeliveries.messageId, secondReply.messageId)));
  expect(failed).toMatchObject({ status: "failed", failureCode: "blocked" });
});

test("one explicitly authorized fallback and provider mapping completion remain fenced", async () => {
  const { buyer, storeId, connection } = await fixture();
  const record = await open(buyer, undefined, undefined, {
    ...authorized,
    resolveDelivery: async () => ({ route: "notification_bot", destinationKey: "fixture", activationStamp: "old" }),
  });
  const now = new Date(Date.now() + 100);
  const [primary] = await claimConversationDeliveries(db, { storeId, now });
  await startConversationDelivery(db, primary, async () => true, now);
  await completeConversationDelivery(db, primary, {
    kind: "definitive_failure", code: "rejected", resolveFallback: async () => ({
      route: "store_bot", destinationKey: "fixture-fallback", activationStamp: "current",
    }),
  }, now);
  const [fallback] = await claimConversationDeliveries(db, { storeId, now });
  expect(await startConversationDelivery(db, fallback, async () => true, now)).toMatchObject({
    route: { route: "store_bot", activationStamp: "current" },
  });
  expect(await completeConversationDelivery(db, primary, { kind: "unknown" }, now)).toBe(false);
  const delivery = await reply(buyer, record, "Another reply", undefined, {
    ...authorized,
    resolveDelivery: async () => ({ route: "store_bot", destinationKey: "provider", activationStamp: "current" }),
  });
  await expect(completeConversationDelivery(db, fallback, {
    kind: "sent", recordMapping: async () => { throw new Error("mapping transaction failed"); },
  }, now)).rejects.toThrow("mapping transaction failed");
  expect((await db.select().from(conversationDeliveries).where(eq(conversationDeliveries.id, fallback.id)))[0].status).toBe("sending");
  await completeConversationDelivery(db, fallback, { kind: "definitive_failure", code: "rejected" }, now);
  expect((await db.select().from(conversationDeliveries).where(eq(conversationDeliveries.id, fallback.id)))[0])
    .toMatchObject({ usedFallback: true, status: "failed" });
  const next = new Date(Date.now() + 100);
  const [later] = await claimConversationDeliveries(db, { storeId, now: next });
  expect(await startConversationDelivery(db, later, async () => true, next)).toMatchObject({ messageId: delivery.messageId });
  // A synthetic canonical buyer-side copy exercises the same transaction hook used by providers.
  expect(await completeConversationDelivery(db, later, {
    kind: "sent", recordMapping: async (tx, input) => {
      await tx.insert(conversationTelegramMappings).values({
        storeId, conversationId: input.conversationId, messageId: input.messageId,
        storeBotConnectionId: connection.id, providerBotId: connection.providerBotId!, activationStamp: "current",
        telegramChatId: "100", telegramMessageId: "200", role: "buyer", direction: "outbound",
      });
    },
  }, next)).toBe(true);
  expect(await db.select().from(conversationTelegramMappings)).toHaveLength(1);
});

test("bounds UTF-16 and concurrent rate, keeps markup plain and treats replay as free", async () => {
  const { buyer } = await fixture();
  await expect(open(buyer, undefined, undefined, authorized, "😀".repeat(751))).rejects.toMatchObject({ code: "invalid_input" });
  await expect(open(buyer, undefined, undefined, authorized, "\u0000hidden")).rejects.toMatchObject({ code: "invalid_input" });
  await expect(open(buyer, undefined, undefined, authorized, "\ud800")).rejects.toMatchObject({ code: "invalid_input" });
  const source = adapterSource();
  const a = await open(buyer, undefined, source, authorized, "<b>Literal text</b>");
  const attempts = await Promise.allSettled(Array.from({ length: CONVERSATION_MESSAGES_PER_MINUTE }, () => open(buyer)));
  expect(attempts.filter(({ status }) => status === "fulfilled")).toHaveLength(CONVERSATION_MESSAGES_PER_MINUTE - 1);
  expect(attempts.find(({ status }) => status === "rejected")).toMatchObject({ reason: { code: "rate_limited" } });
  expect(await open(buyer, undefined, source, authorized, "<b>Literal text</b>")).toMatchObject({ replayed: true });
  const history = await listMessages(db, buyer, { conversationId: a.conversationId });
  expect(history.items[0].text).toBe("<b>Literal text</b>");
});
