import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../src/db/schema";
import { loadHomeViewModel } from "../../src/app/[locale]/app/stores/[storeId]/home-view-model";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  conversationDeliveries, conversationMessages, conversationTelegramBindings, conversationTelegramChallenges,
  conversationTelegramMessages, conversationTelegramPrompts, conversations, memberships, products, stores, users,
} from "../../src/db/schema";
import type { Database, Transaction } from "../../src/db/types";
import {
  appendReply, claimDelivery, completeDelivery, conversationLimits, getConversation, getConversationMessage, listInbox,
  listMessages, openOrReuseAndAppend, setConversationStatus, startDelivery,
  type ContextRef, type DeliveryRoute,
} from "../../src/modules/conversations";
import { AppError } from "../../src/modules/identity";
import { changeStoreControl } from "../../src/modules/founder-store-control";
import { conversationRoute, conversationSource, seedConversationFixture } from "../fixtures/conversations";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
let f: Awaited<ReturnType<typeof seedConversationFixture>>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("conversations");
  ({ db, close } = openDatabase(disposable.url));
});

beforeEach(async () => {
  await truncateIdentityTables(db);
  f = await seedConversationFixture(db);
});

afterAll(async () => {
  await close?.();
  await disposable?.drop();
});

function inquiry(actor = f.buyer, context: ContextRef = { kind: "store" }, route: DeliveryRoute = { kind: "unavailable" }) {
  return { storeId: f.first.storeId, actor, context, route, source: conversationSource(), text: "A question" };
}

function sellerReply(parent: { id: string; conversationId: string }, route = conversationRoute("buyer-store-bot")) {
  return {
    storeId: f.first.storeId, actor: f.first.actor, route, parentId: parent.id,
    conversationId: parent.conversationId, source: { kind: "dashboard" as const, operationKey: randomUUID() },
    text: "A reply",
  };
}

function lifecycle(conversationId: string, expectedVersion: number, action: "close" | "reopen") {
  return { storeId: f.first.storeId, actor: f.first.actor, conversationId, expectedVersion, action };
}

test("pilot-enabled Home and dashboard conversation reads work with SELECT-only membership access", async () => {
  const { message } = await openOrReuseAndAppend(db, inquiry());
  const { storeId, actor } = f.first;
  const scoped = { storeId, actor, conversationId: message.conversationId };
  const role = sql.identifier(`conversation_read_${randomUUID().replaceAll("-", "")}`);
  const client = postgres(disposable.url, { max: 1, prepare: false });
  const runtime = drizzle(client, { schema });
  await db.execute(sql`create role ${role}`);
  try {
    await db.execute(sql`grant usage on schema public to ${role}`);
    // Disposable fixture: like staging, users/stores can be locked, but
    // memberships has SELECT only. No hosted grants are changed.
    await db.execute(sql`grant select on all tables in schema public to ${role}`);
    await db.execute(sql`grant update (updated_at) on users to ${role}`);
    await db.execute(sql`grant update (updated_at) on stores to ${role}`);
    await runtime.execute(sql`set role ${role}`);
    const [grants] = await runtime.execute(sql`select
      has_table_privilege(current_user, 'memberships', 'SELECT') as can_read,
      has_any_column_privilege(current_user, 'memberships', 'UPDATE') as can_update`);
    expect(grants).toMatchObject({ can_read: true, can_update: false });
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
    vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
    vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true");
    vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID", storeId);
    vi.stubEnv("CONVERSATIONS_ENABLED", "true");
    vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", storeId);
    await expect(loadHomeViewModel(runtime, actor.principal, storeId, "ar"))
      .resolves.toMatchObject({ kind: "active", attentionConversationsCount: 1 });
    await expect(listInbox(runtime, scoped)).resolves.toMatchObject({ waitingForMerchant: 1 });
    await expect(getConversation(runtime, scoped)).resolves.toMatchObject({ id: message.conversationId });
    await expect(getConversationMessage(runtime, { ...scoped, messageId: message.id })).resolves.toEqual(message);
    await expect(listMessages(runtime, scoped)).resolves.toMatchObject({ messages: [message] });
    await expect(listInbox(runtime, { storeId, actor: f.second.actor })).rejects.toMatchObject({ code: "forbidden" });
    await db.update(memberships).set({ status: "revoked" })
      .where(and(eq(memberships.storeId, storeId), eq(memberships.userId, actor.principal.userId)));
    await expect(listInbox(runtime, scoped)).rejects.toMatchObject({ code: "membership_revoked" });
  } finally {
    vi.unstubAllEnvs();
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});

test("C05/C18: inbox survives absent merchant routes; blocked buyer delivery is visible", async () => {
  const { message } = await openOrReuseAndAppend(db, inquiry());
  expect(message.delivery).toEqual({ status: "failed", failure: "no_route" });
  const inbox = await listInbox(db, { storeId: f.first.storeId, actor: f.first.actor });
  expect(inbox.waitingForMerchant).toBe(1);
  expect(inbox.items[0].latest).toEqual(message);
  const { message: response } = await appendReply(db, sellerReply(message));
  const job = await claimDelivery(db, { storeId: f.first.storeId });
  expect(job).toMatchObject({
    buyerId: f.buyer.buyerId, recipientRole: "buyer", message: { id: response.id },
    parent: { id: message.id, excerpt: message.text },
  });
  expect(await completeDelivery(db, job!, { kind: "sent", externalMessageId: "99" })).toBe(false);
  expect(await startDelivery(db, job!, async () => {})).toBe(true);
  expect(await completeDelivery(db, job!, {
    kind: "failed", failure: "blocked", fallback: conversationRoute("wrong-role"),
  })).toBe(true);
  const history = await listMessages(db, { ...sellerReply(message), conversationId: message.conversationId });
  expect(history.messages[1].delivery).toEqual({ status: "failed", failure: "blocked" });
  expect(await claimDelivery(db, { storeId: f.first.storeId })).toBeNull();
});

test("C06/C07: four exchanges retain exact parents and target the correct interleaved buyer", async () => {
  const { message: first } = await openOrReuseAndAppend(db, inquiry());
  const [admin] = await db.insert(users).values({
    email: "founder@example.test", passwordHash: "fixture", isPlatformAdmin: true,
  }).returning({ id: users.id });
  const { principal } = await seedVerifiedFounder(db, admin);
  await changeStoreControl(db, principal, {
    storeId: f.first.storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID(),
  });
  const { message: other } = await openOrReuseAndAppend(db, inquiry(f.otherBuyer));
  await appendReply(db, sellerReply(other));
  let parent = first;
  const transcript = [first];
  for (let turn = 0; turn < 4; turn++) {
    if (turn > 0) {
      const { message } = await appendReply(db, {
        ...inquiry(), parentId: parent.id, conversationId: first.conversationId, text: `Buyer ${turn}`,
      });
      parent = message;
      transcript.push(message);
    }
    const { message } = await appendReply(db, { ...sellerReply(parent), text: `Merchant ${turn}` });
    parent = message;
    transcript.push(message);
  }
  const result = await listMessages(db, { storeId: f.first.storeId, actor: f.buyer, conversationId: first.conversationId });
  expect(result.messages).toEqual(transcript);
  expect(transcript.map((message) => message.parentId)).toEqual([null, ...transcript.slice(0, -1).map(({ id }) => id)]);
  const claims = await Promise.all(Array.from({ length: 5 }, () => claimDelivery(db, { storeId: f.first.storeId })));
  expect(new Set(claims.map((claim) => claim?.deliveryId)).size).toBe(5);
  expect(claims.filter((claim) => claim?.buyerId === f.otherBuyer.buyerId)).toHaveLength(1);
  for (const claim of claims) {
    expect(claim?.buyerId).toBe(claim?.conversationId === other.conversationId ? f.otherBuyer.buyerId : f.buyer.buyerId);
  }
});

test("C14: sources replay atomically across concurrent callers and reject changed payloads", async () => {
  const input = inquiry(f.buyer, { kind: "store" }, conversationRoute("merchant"));
  let mappings = 0;
  const results = await Promise.all(Array.from({ length: 6 }, () => openOrReuseAndAppend(db, {
    ...input, afterAppend: async (tx, message) => {
      await tx.insert(conversationTelegramMessages).values({
        storeId: input.storeId, endpointKey: "fixture-endpoint", chatId: "1000", telegramMessageId: "42",
        conversationId: message.conversationId, messageId: message.id, viewerRole: "buyer", direction: "inbound",
      });
      mappings++;
    },
  })));
  expect(mappings).toBe(1);
  expect(results.filter((result) => !result.replayed)).toHaveLength(1);
  expect(new Set(results.map((result) => result.message.id)).size).toBe(1);
  const source = { ...input.source, updateKey: "alias-update" };
  expect(await openOrReuseAndAppend(db, { ...input, source, route: { kind: "unavailable" } }))
    .toMatchObject({ replayed: true, message: results[0].message });
  await expect(openOrReuseAndAppend(db, { ...input, source, text: "Edited" })).rejects.toMatchObject({ code: "conflict" });
  await expect(openOrReuseAndAppend(db, { ...input, source: { ...source, messageKey: "different-message" } }))
    .rejects.toMatchObject({ code: "conflict" });
  await expect(openOrReuseAndAppend(db, { ...input, context: { kind: "cart" } }))
    .rejects.toMatchObject({ code: "conflict" });

  const failure = new AppError("conflict", 409);
  const next = inquiry(f.buyer, { kind: "cart" });
  await expect(openOrReuseAndAppend(db, { ...next, afterAppend: async () => { throw failure; } })).rejects.toBe(failure);
  expect(await db.select().from(conversationMessages)).toHaveLength(1);
  expect(await db.select().from(conversations)).toHaveLength(1);
  const [delivery] = await db.select().from(conversationDeliveries);
  await expect(db.insert(conversationDeliveries).values({ ...delivery, id: randomUUID() }))
    .rejects.toMatchObject({ cause: { code: "23505" } });
  expect(await openOrReuseAndAppend(db, next)).toMatchObject({ replayed: false });
  const reply = sellerReply(results[0].message);
  expect(await appendReply(db, reply)).toMatchObject({ replayed: false });
  expect(await appendReply(db, reply)).toMatchObject({ replayed: true });
  await expect(appendReply(db, { ...reply, text: "Changed dashboard reply" })).rejects.toMatchObject({ code: "conflict" });
});

test("C15: commands, queries, parents and references enforce store and buyer ownership", async () => {
  const { message } = await openOrReuseAndAppend(db, inquiry(f.buyer, { kind: "order", id: f.order.id }));
  const other = (await openOrReuseAndAppend(db, inquiry(f.otherBuyer))).message;
  const read = { storeId: f.first.storeId, actor: f.first.actor, conversationId: message.conversationId };
  expect((await getConversation(db, read)).context).toEqual({ kind: "order", number: "1042" });
  const product = (await openOrReuseAndAppend(db, inquiry(f.buyer, { kind: "product", id: f.product.id }))).message;
  await db.update(products).set({ status: "archived", nameEn: "Changed" }).where(eq(products.id, f.product.id));
  expect((await getConversation(db, { ...read, conversationId: product.conversationId })).context)
    .toEqual({ kind: "product", nameAr: "منتج", nameEn: "Fixture product" });
  await expect(getConversation(db, { ...read, actor: f.second.actor })).rejects.toMatchObject({ code: "forbidden" });
  await expect(listMessages(db, { ...read, actor: f.otherBuyer })).rejects.toMatchObject({ code: "not_found" });
  await expect(getConversation(db, { ...read, actor: f.second.actor, storeId: f.second.storeId }))
    .rejects.toMatchObject({ code: "not_found" });
  await expect(appendReply(db, { ...inquiry(f.otherBuyer), conversationId: message.conversationId, parentId: message.id }))
    .rejects.toMatchObject({ code: "not_found" });
  await expect(appendReply(db, { ...sellerReply(message), parentId: other.id }))
    .rejects.toMatchObject({ code: "not_found" });
  await expect(openOrReuseAndAppend(db, inquiry(f.otherBuyer, { kind: "order", id: f.order.id })))
    .rejects.toMatchObject({ code: "not_found" });
  await expect(openOrReuseAndAppend(db, { ...inquiry(f.foreignBuyer, { kind: "product", id: f.product.id }),
    storeId: f.second.storeId })).rejects.toMatchObject({ code: "not_found" });
  await expect(openOrReuseAndAppend(db, inquiry(f.foreignBuyer))).rejects.toMatchObject({ code: "forbidden" });
  const forged = { ...sellerReply(message), source: conversationSource(), actor: {
    kind: "merchant_channel" as const, userId: f.first.user.id,
    channel: async () => { throw new AppError("forbidden", 403); },
  } };
  await expect(appendReply(db, forged)).rejects.toMatchObject({ code: "forbidden" });
  expect(await claimDelivery(db, { storeId: f.second.storeId })).toBeNull();
  await expect(db.update(conversationMessages).set({ parentId: other.id }).where(eq(conversationMessages.id, message.id)))
    .rejects.toMatchObject({ cause: { code: "23503" } });
  await expect(db.update(conversations).set({ buyerId: f.foreignBuyer.buyerId }).where(eq(conversations.id, message.conversationId)))
    .rejects.toMatchObject({ cause: { code: "23503" } });
});

test("C16: a suspended workspace is read-only; revoked memberships and disabled accounts cannot act", async () => {
  const { message } = await openOrReuseAndAppend(db, inquiry());
  const reply = sellerReply(message);
  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, f.first.storeId));
  await expect(listMessages(db, reply)).resolves.toMatchObject({ messages: [message] });
  await expect(appendReply(db, reply)).rejects.toMatchObject({ code: "store_suspended" });
  await expect(setConversationStatus(db, lifecycle(message.conversationId, 1, "close")))
    .rejects.toMatchObject({ code: "store_suspended" });
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, f.first.storeId));
  const memberScope = and(eq(memberships.storeId, f.first.storeId), eq(memberships.userId, f.first.user.id));
  await db.update(memberships).set({ status: "revoked" }).where(memberScope);
  await expect(appendReply(db, reply)).rejects.toMatchObject({ code: "membership_revoked" });
  await db.update(memberships).set({ status: "active" }).where(memberScope);
  await db.update(users).set({ status: "disabled" }).where(eq(users.id, f.first.user.id));
  await expect(appendReply(db, reply)).rejects.toMatchObject({ code: "forbidden" });
});

test("C15/C16: both pairing purposes are scoped and merchant locators retain their original consent ID", async () => {
  const { first, second } = f;
  const now = new Date();
  const challenge = {
    storeId: first.storeId, providerBotId: first.storeBot.providerBotId!, activationStamp: "active",
    ownerUserId: first.user.id, expiresAt: new Date(now.getTime() + 600_000), tokenHash: randomUUID(),
  };
  await expect(db.insert(conversationTelegramChallenges).values(challenge))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await expect(db.insert(conversationTelegramChallenges).values({
    ...challenge, notificationBotId: second.merchantBot.id,
  })).rejects.toMatchObject({ cause: { code: "23503" } });
  await expect(db.insert(conversationTelegramChallenges).values({
    ...challenge, storeBotId: first.storeBot.id, notificationBotId: first.merchantBot.id,
  })).rejects.toMatchObject({ cause: { code: "23514" } });
  const [issued] = await db.insert(conversationTelegramChallenges).values({
    ...challenge, notificationBotId: first.merchantBot.id, providerBotId: first.merchantBot.providerBotId!,
    expectedTelegramUserId: "2001",
  }).returning();
  const scope = eq(conversationTelegramChallenges.id, issued.id);
  const observation = { observedAt: now, observedChatId: "2001", observedTelegramUserId: "2001" };
  await expect(db.update(conversationTelegramChallenges).set(observation).where(scope))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await db.update(conversationTelegramChallenges).set({ ...observation, confirmationHash: randomUUID() }).where(scope);
  await expect(db.update(conversationTelegramChallenges).set({ confirmedAt: now }).where(scope))
    .rejects.toMatchObject({ cause: { code: "23514" } });
  await db.update(conversationTelegramChallenges).set({ confirmedAt: now, testedAt: now }).where(scope);
  expect(await db.select().from(conversationTelegramBindings)).toHaveLength(0);

  const binding = {
    storeId: first.storeId, storeBotId: first.storeBot.id, providerBotId: first.storeBot.providerBotId!,
    activationStamp: "active", userId: first.user.id, chatId: "2001", telegramUserId: "2001",
    verifiedAt: now, consentedAt: now,
  };
  const [old] = await db.insert(conversationTelegramBindings).values(binding).returning();
  expect(old.testedAt).toBeNull();
  const { message } = await openOrReuseAndAppend(db, inquiry());
  const mapping = {
    storeId: first.storeId, endpointKey: "merchant", chatId: old.chatId, telegramMessageId: "42",
    conversationId: message.conversationId, messageId: message.id, direction: "delivered" as const,
  };
  await expect(db.insert(conversationTelegramMessages).values({
    ...mapping, viewerRole: "buyer", recipientBindingId: old.id,
  })).rejects.toMatchObject({ cause: { code: "23514" } });
  await db.insert(conversationTelegramMessages).values({ ...mapping, viewerRole: "merchant", recipientBindingId: old.id });
  await expect(db.insert(conversationTelegramPrompts).values({
    storeId: second.storeId, recipientBindingId: old.id, telegramMessageId: "43", endpointKey: "merchant",
    chatId: old.chatId, telegramUserId: old.telegramUserId, expiresAt: challenge.expiresAt,
    actorRole: "merchant", conversationId: message.conversationId, parentId: message.id,
  })).rejects.toMatchObject({ cause: { code: "23503" } });
  await db.update(conversationTelegramBindings).set({ revokedAt: now }).where(eq(conversationTelegramBindings.id, old.id));
  const [fresh] = await db.insert(conversationTelegramBindings).values(binding).returning();
  expect(fresh.id).not.toBe(old.id);
  const [locator] = await db.select({ binding: conversationTelegramBindings }).from(conversationTelegramMessages)
    .innerJoin(conversationTelegramBindings, and(
      eq(conversationTelegramMessages.storeId, conversationTelegramBindings.storeId),
      eq(conversationTelegramMessages.recipientBindingId, conversationTelegramBindings.id),
    ));
  expect(locator.binding).toMatchObject({ id: old.id, revokedAt: now });
});

test("C17: concurrent opens reuse a thread and keyset pages do not shift after appends", async () => {
  const opened = await Promise.all(Array.from({ length: 5 }, () => openOrReuseAndAppend(db, inquiry())));
  expect(new Set(opened.map(({ message }) => message.conversationId)).size).toBe(1);
  const { conversationId } = opened[0].message;
  const read = { storeId: f.first.storeId, actor: f.buyer, conversationId, limit: 2 };
  const recent = await listMessages(db, read);
  expect(recent.messages.map(({ seq }) => seq)).toEqual([4, 5]);
  await appendReply(db, sellerReply(recent.messages[1]));
  const older = await listMessages(db, { ...read, cursor: recent.nextCursor! });
  expect(older.messages.map(({ seq }) => seq)).toEqual([2, 3]);
  expect((await listMessages(db, { ...read, cursor: older.nextCursor! })).messages.map(({ seq }) => seq)).toEqual([1]);
  const next = await openOrReuseAndAppend(db, inquiry(f.otherBuyer));
  const page = await listInbox(db, { storeId: f.first.storeId, actor: f.first.actor, limit: 1 });
  expect(page.items[0].id).toBe(next.message.conversationId);
  expect((await listInbox(db, { storeId: f.first.storeId, actor: f.first.actor, limit: 1,
    cursor: page.nextCursor! })).items[0].id).toBe(conversationId);
});

test("C17: close and buyer append are ordered, and replacing an old thread requires an explicit choice", async () => {
  const { message } = await openOrReuseAndAppend(db, inquiry());
  const thread = message.conversationId;
  const reply = { ...inquiry(), conversationId: thread, parentId: message.id };
  const [closed, appended] = await Promise.allSettled([
    setConversationStatus(db, lifecycle(thread, 1, "close")), appendReply(db, reply),
  ]);
  expect(appended.status).toBe("fulfilled");
  const read = { storeId: f.first.storeId, actor: f.buyer, conversationId: thread };
  const current = await getConversation(db, read);
  expect(current).toMatchObject({ status: "waiting_for_merchant", lastSeq: 2 });
  if (closed.status === "fulfilled") expect(current.version).toBe(3);
  else expect(closed.reason).toMatchObject({ code: "stale_revision" });
  const response = await appendReply(db, sellerReply(message));
  const version = current.version + 1;
  await setConversationStatus(db, lifecycle(thread, version, "close"));
  await expect(appendReply(db, sellerReply(message))).rejects.toMatchObject({ code: "conflict" });
  expect(await setConversationStatus(db, lifecycle(thread, version + 1, "reopen")))
    .toMatchObject({ status: "waiting_for_buyer" });
  await setConversationStatus(db, lifecycle(thread, version + 2, "close"));
  const newer = await openOrReuseAndAppend(db, inquiry());
  await expect(appendReply(db, { ...reply, source: conversationSource(), parentId: response.message.id }))
    .rejects.toMatchObject({ openConversationId: newer.message.conversationId });
  expect((await listMessages(db, read)).messages).toHaveLength(3);
});

test("C14: claims fence stale starts and completions, retry once per claim, expire safely", async () => {
  const input = inquiry(f.buyer, { kind: "store" }, conversationRoute("primary"));
  const { message } = await openOrReuseAndAppend(db, input);
  const claim = (await claimDelivery(db, input))!;
  const job = eq(conversationDeliveries.id, claim.deliveryId);
  await db.update(conversationDeliveries).set({ leaseUntil: sql`clock_timestamp() - interval '1 second'` }).where(job);
  const renewed = (await claimDelivery(db, input))!;
  expect(renewed).toMatchObject({ deliveryId: claim.deliveryId, attempts: 0 });
  expect(renewed.token).not.toBe(claim.token);
  expect(await startDelivery(db, claim, async () => {})).toBe(false);
  expect(await completeDelivery(db, claim, { kind: "failed", failure: "blocked" })).toBe(false);
  const startRace = await Promise.all([startDelivery(db, renewed, async () => {}), startDelivery(db, renewed, async () => {})]);
  expect(startRace.sort()).toEqual([false, true]);
  await completeDelivery(db, renewed, { kind: "retry", delaySeconds: 60 });
  expect(await claimDelivery(db, input)).toBeNull();
  await db.update(conversationDeliveries).set({ nextAttemptAt: sql`clock_timestamp()` }).where(job);
  const retried = (await claimDelivery(db, input))!;
  expect(retried.attempts).toBe(1);
  await startDelivery(db, retried, async () => {});
  await completeDelivery(db, retried, { kind: "failed", failure: "blocked", fallback: conversationRoute("fallback") });
  const fallback = (await claimDelivery(db, input))!;
  expect(fallback.route.destination).toBe("fallback");
  await startDelivery(db, fallback, async () => {});
  await db.update(conversationDeliveries).set({ leaseUntil: sql`clock_timestamp() - interval '1 second'` }).where(job);
  expect(await claimDelivery(db, input)).toBeNull();
  expect(await completeDelivery(db, fallback, { kind: "sent", externalMessageId: "50" })).toBe(false);
  expect((await listMessages(db, { ...input, conversationId: message.conversationId })).messages[0].delivery)
    .toEqual({ status: "unknown", failure: "ambiguous" });

  const expired = await openOrReuseAndAppend(db, { ...input, source: conversationSource() });
  await db.update(conversationDeliveries).set({ expiresAt: sql`clock_timestamp() - interval '1 second'` })
    .where(eq(conversationDeliveries.messageId, expired.message.id));
  expect(await claimDelivery(db, input)).toBeNull();
  expect((await listMessages(db, { ...input, conversationId: message.conversationId })).messages[1].delivery)
    .toEqual({ status: "failed", failure: "expired" });
});

test("C14: send acknowledgement and mapping commit together", async () => {
  const input = inquiry(f.buyer, { kind: "store" }, conversationRoute("merchant"));
  await openOrReuseAndAppend(db, input);
  const job = (await claimDelivery(db, input))!;
  await startDelivery(db, job, async () => {});
  const map = (tx: Transaction) => tx.insert(conversationTelegramMessages)
    .values({
      storeId: input.storeId, endpointKey: "fixture-merchant", chatId: "1001", telegramMessageId: "56",
      conversationId: job.conversationId, messageId: job.message.id, viewerRole: "merchant", direction: "delivered",
    });
  await expect(completeDelivery(db, job, { kind: "sent", externalMessageId: "56",
    map: async (tx) => { await map(tx); throw new Error("mapping rollback"); },
  })).rejects.toThrow("mapping rollback");
  expect(await db.select().from(conversationTelegramMessages)).toHaveLength(0);
  expect(await completeDelivery(db, job, { kind: "sent", externalMessageId: "56", map: async (tx) => { await map(tx); } }))
    .toBe(true);
  expect(await db.select().from(conversationTelegramMessages)).toHaveLength(1);
  expect((await db.select().from(conversationDeliveries))[0]).toMatchObject({ status: "sent", externalMessageId: "56" });
});

test("C22: raw text remains plain, UTF-16 is bounded and concurrent spam is limited per actor/store", async () => {
  const input = inquiry();
  const text = "<script>alert('fixture')</script>\nسؤال";
  expect((await openOrReuseAndAppend(db, { ...input, text })).message.text).toBe(text);
  for (const invalid of ["💬".repeat(751), "\ud800", "a\u0000b", "\t\n"]) {
    await expect(openOrReuseAndAppend(db, { ...input, text: invalid })).rejects.toMatchObject({ code: "invalid_input" });
  }
  const burst = await Promise.allSettled(Array.from({ length: conversationLimits.messagesPerMinute + 2 },
    () => openOrReuseAndAppend(db, inquiry())));
  expect(burst.filter((result) => result.status === "fulfilled")).toHaveLength(conversationLimits.messagesPerMinute - 1);
  for (const result of burst) {
    if (result.status === "rejected") expect(result.reason).toMatchObject({ code: "rate_limited" });
  }
  expect((await openOrReuseAndAppend(db, { ...input, text })).replayed).toBe(true);
  expect((await openOrReuseAndAppend(db, inquiry(f.otherBuyer))).message.seq).toBe(1);
});

test("product context records only the authored name and language and stays unchanged after a rename", async () => {
  await db.update(products).set({ name: "شاي", nameLocale: "ar", nameAr: null, nameEn: null }).where(eq(products.id, f.product.id));
  const { message } = await openOrReuseAndAppend(db, inquiry(f.buyer, {kind: "product", id: f.product.id}));
  await db.update(products).set({ name: "Renamed", nameLocale: "en" }).where(eq(products.id, f.product.id));
  const view = await getConversation(db, {storeId: f.first.storeId, actor: f.first.actor, conversationId: message.conversationId});
  expect(view.context).toEqual({kind: "product", name: "شاي", nameLocale: "ar"});
});
