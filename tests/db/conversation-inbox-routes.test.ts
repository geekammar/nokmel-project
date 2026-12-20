import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  channelConnections,
  conversationDeliveries,
  conversationMessages,
  conversationTelegramMessages,
  conversations,
  notificationBots,
  memberships,
  users,
  operationKeys,
  stores,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  issueSession,
  requireMerchantWorkspaceAccess,
  type IssuedSession,
} from "../../src/modules/identity";
import {
  appendReply,
  openOrReuseAndAppend,
  type ConversationActor,
} from "../../src/modules/conversations";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  SESSION_COOKIE,
} from "../../src/shared/cookies";
import { GET as inboxRoute } from "../../src/app/api/stores/[storeId]/conversations/route";
import { GET as detailRoute } from "../../src/app/api/stores/[storeId]/conversations/[conversationId]/route";
import { POST as messageRoute } from "../../src/app/api/stores/[storeId]/conversations/[conversationId]/messages/route";
import { POST as retryRoute } from "../../src/app/api/stores/[storeId]/conversations/[conversationId]/messages/[messageId]/retry/route";
import { POST as statusRoute } from "../../src/app/api/stores/[storeId]/conversations/[conversationId]/status/route";
import {
  buyerRelayRoute, createTelegramProvider, deliverTelegramConversationMessage,
  getNotificationBotStatus, runTelegramConversationWorker,
} from "../../src/modules/channels";
import { POST as pairingRoute } from "../../src/app/api/stores/[storeId]/conversations/telegram-pairing/route";
import { POST as schedulerRoute } from "../../src/app/api/internal/notifications/scheduler/route";
import { POST as createCategoryRoute } from "../../src/app/api/stores/[storeId]/categories/route";
import { POST as updateSalesProcessRoute } from "../../src/app/api/stores/[storeId]/sales-process/route";
import { GET as channelRoute } from "../../src/app/api/stores/[storeId]/channel/route";
import { GET as notificationOverviewRoute } from "../../src/app/api/stores/[storeId]/notifications/route";
import { getMerchantOrder } from "../../src/modules/orders";
import { TelegramProviderError } from "../../src/modules/channels/telegram-provider";
import { encryptChannelSecret } from "../../src/modules/channels/secret-box";
import { seedViewerTelegramAttempts, viewerTelegramFixture } from "../fixtures/viewer-telegram";
import { seedConversationFixture } from "../fixtures/conversations";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const state = vi.hoisted(() => ({
  db: undefined as unknown as Database,
  send: vi.fn(),
}));
vi.mock("@/db/client", () => ({ database: () => state.db }));
vi.mock("@/modules/channels/telegram-api", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/modules/channels/telegram-api")>(),
  createTelegramProvider: () => ({ sendMessage: state.send }),
}));

const ORIGIN = "http://localhost";
let disposable: DisposableDatabase;
let close: () => Promise<void>;
let f: Awaited<ReturnType<typeof seedConversationFixture>>;
let firstAuth: { session: IssuedSession; cookie: { session: string; csrf: string } };
let secondAuth: { session: IssuedSession; cookie: { session: string; csrf: string } };

beforeAll(async () => {
  disposable = await createDisposableDatabase("conversation_inbox_routes");
  const connection = openDatabase(disposable.url);
  state.db = connection.db;
  close = connection.close;
  delete process.env.APP_ORIGIN;
  process.env.CONVERSATIONS_ENABLED = "true";
});

afterAll(async () => {
  vi.unstubAllEnvs();
  delete process.env.CONVERSATIONS_ENABLED;
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  state.send.mockReset().mockResolvedValue({ messageId: 42 });
  await truncateIdentityTables(state.db);
  f = await seedConversationFixture(state.db);
  vi.stubEnv("CHANNEL_SECRET_KEY", Buffer.alloc(32, 7).toString("base64"));
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", `${f.first.storeId},${f.second.storeId}`);
  const now = new Date();
  await state.db.update(channelConnections).set({
    status: "active",
    botTokenCiphertext: encryptChannelSecret("synthetic-store-bot-token"),
    botUsername: "fixture_store_bot",
    providerVerifiedAt: now,
    activatedAt: now,
  }).where(and(
    eq(channelConnections.storeId, f.first.storeId),
    eq(channelConnections.id, f.first.storeBot.id),
  ));
  const firstSession = await issueSession(state.db, f.first.user.id);
  const secondSession = await issueSession(state.db, f.second.user.id);
  firstAuth = {
    session: firstSession,
    cookie: { session: firstSession.sessionToken, csrf: firstSession.csrfToken },
  };
  secondAuth = {
    session: secondSession,
    cookie: { session: secondSession.sessionToken, csrf: secondSession.csrfToken },
  };
  process.env.CONVERSATIONS_ENABLED = "true";
});

function request(
  path: string,
  options: {
    method?: "GET" | "POST";
    body?: unknown;
    auth?: { session: string; csrf: string };
    csrf?: string | null;
  } = {},
): NextRequest {
  const headers = new Headers();
  if (options.method === "POST") {
    headers.set("origin", ORIGIN);
    headers.set("content-type", "application/json");
    if (options.csrf !== null) headers.set(CSRF_HEADER, options.csrf ?? options.auth?.csrf ?? "");
  }
  const req = new NextRequest(`${ORIGIN}${path}`, {
    method: options.method ?? "GET",
    headers,
    ...(options.method === "POST" ? { body: JSON.stringify(options.body ?? {}) } : {}),
  });
  if (options.auth) {
    req.cookies.set(SESSION_COOKIE, options.auth.session);
    req.cookies.set(CSRF_COOKIE, options.auth.csrf);
  }
  return req;
}

async function buyerConversation(
  buyer: Extract<ConversationActor, { kind: "buyer" }>,
  context: { kind: "store" } | { kind: "product"; id: string } = { kind: "store" },
  text = "A customer question",
) {
  return openOrReuseAndAppend(state.db, {
    storeId: f.first.storeId,
    actor: buyer,
    context,
    text,
    route: { kind: "unavailable" },
    source: { kind: "channel", endpoint: "fixture", updateKey: randomUUID(), messageKey: randomUUID() },
  });
}

async function addSyntheticHistory(conversationId: string, count: number) {
  await state.db.transaction(async (tx) => {
    const [thread] = await tx.select().from(conversations).where(eq(conversations.id, conversationId));
    const existing = await tx.select({ id: conversationMessages.id, seq: conversationMessages.seq })
      .from(conversationMessages).where(eq(conversationMessages.conversationId, conversationId))
      .orderBy(conversationMessages.seq);
    let lastId = existing[existing.length - 1]?.id ?? null;
    let seq = existing[existing.length - 1]?.seq ?? 0;
    const timestamp = new Date(thread.lastActivityAt.getTime() + 60_000);
    for (let index = 0; index < count; index++) {
      seq += 1;
      const id = randomUUID();
      await tx.insert(conversationMessages).values({
        id,
        storeId: f.first.storeId,
        conversationId,
        seq,
        senderRole: "buyer",
        senderBuyerId: f.buyer.buyerId,
        senderUserId: null,
        text: `Synthetic history ${seq}`,
        parentId: lastId,
        fingerprint: "a".repeat(64),
        createdAt: timestamp,
      });
      await tx.insert(conversationDeliveries).values({
        storeId: f.first.storeId,
        conversationId,
        messageId: id,
        recipientRole: "merchant",
        status: "failed",
        failure: "no_route",
        nextAttemptAt: timestamp,
        expiresAt: new Date(timestamp.getTime() + 3_600_000),
      });
      lastId = id;
    }
    await tx.update(conversations).set({
      lastSeq: seq,
      version: seq,
      lastActivityAt: timestamp,
      status: "waiting_for_merchant",
      closedAt: null,
    }).where(eq(conversations.id, conversationId));
  });
}

test("a live read-only viewer sees their inbox but cannot reply, retry, close or change store data", async () => {
  const { message } = await buyerConversation(f.buyer);
  const [viewer] = await state.db.insert(users).values({
    email: "viewer-role-fixture@example.test", passwordHash: "fixture",
  }).returning();
  const [membership] = await state.db.insert(memberships).values({
    userId: viewer.id, storeId: f.first.storeId, role: "viewer",
  }).returning();
  const session = await issueSession(state.db, viewer.id);
  const auth = { session: session.sessionToken, csrf: session.csrfToken };
  const principal = { ...f.first.actor.principal, userId: viewer.id };
  const storeId = f.first.storeId;
  const conversationId = message.conversationId;
  const inboxHref = `/api/stores/${storeId}/conversations`;
  const detailHref = `${inboxHref}/${conversationId}`;
  const store = { params: Promise.resolve({ storeId }) };
  const thread = { params: Promise.resolve({ storeId, conversationId }) };
  const retry = { params: Promise.resolve({ storeId, conversationId, messageId: message.id }) };
  const post = (href: string, body: object = {}) => request(href, {
    method: "POST", auth, body: { operationKey: randomUUID(), ...body },
  });

  const inbox = await inboxRoute(request(inboxHref, { auth }), store);
  expect(inbox.status).toBe(200);
  expect(inbox.headers.get("Cache-Control")).toContain("no-store");
  expect(await inbox.json()).toMatchObject({ readOnly: true, readOnlyReason: "viewer",
    items: [{ id: conversationId }] });
  const detail = await detailRoute(request(detailHref, { auth }), thread);
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({ readOnly: true, readOnlyReason: "viewer",
    messages: [{ id: message.id }] });
  const order = await getMerchantOrder(state.db, principal, storeId, f.order.id);
  expect(order).toMatchObject({ canOperate: false, availableCommands: [], access: { role: "viewer" } });

  for (const response of await Promise.all([
    messageRoute(post(`${detailHref}/messages`, { text: "Blocked" }), thread),
    retryRoute(post(`${detailHref}/messages/${message.id}/retry`), retry),
    statusRoute(post(`${detailHref}/status`, { expectedVersion: 1, action: "close" }), thread),
    createCategoryRoute(post(`/api/stores/${storeId}/categories`, { nameEn: "Blocked" }), store),
    updateSalesProcessRoute(post(`/api/stores/${storeId}/sales-process`, {
      expectedRevision: 0, quantitySelectionEnabled: true, inventoryTrackingEnabled: true,
    }), store),
  ])) expect(response.status).toBe(403);

  // The conversation domain denies direct authenticated actor writes too; it
  // must not rely only on the HTTP guard or trust a simulated provider adapter.
  for (const actor of [
    { kind: "dashboard" as const, principal },
    { kind: "merchant_channel" as const, userId: viewer.id, channel: async () => {} },
  ]) {
    const source = actor.kind === "dashboard"
      ? { kind: "dashboard" as const, operationKey: randomUUID() }
      : { kind: "channel" as const, endpoint: "fixture", updateKey: randomUUID(), messageKey: randomUUID() };
    await expect(appendReply(state.db, { actor, storeId, conversationId, parentId: message.id,
      source, route: { kind: "unavailable" }, text: "Also blocked" }))
      .rejects.toMatchObject({ status: 403 });
  }
  expect(await state.db.select().from(conversationMessages)).toHaveLength(1);
  expect(await state.db.select().from(operationKeys)).toHaveLength(0);
  expect(state.send).not.toHaveBeenCalled();

  const second = f.second.storeId;
  expect((await inboxRoute(request(`/api/stores/${second}/conversations`, { auth }),
    { params: Promise.resolve({ storeId: second }) })).status).toBe(403);
  await state.db.update(memberships).set({ status: "revoked", revokedAt: new Date() })
    .where(eq(memberships.id, membership.id));
  expect((await inboxRoute(request(inboxHref, { auth }), store)).status).toBe(403);
  await expect(requireMerchantWorkspaceAccess(state.db, principal, storeId, "read"))
    .rejects.toMatchObject({ code: "membership_revoked" });
});

test("viewer reads Telegram setup status without access to linking capabilities or pending identity", async () => {
  const storeId = f.first.storeId;
  const connectionId = f.first.storeBot.id;
  const botId = f.first.merchantBot.id;
  await state.db.update(notificationBots).set({ botUsername: "fixture_merchant_bot" })
    .where(eq(notificationBots.id, botId));
  await seedViewerTelegramAttempts(state.db, { storeId, connectionId, botId });

  const [viewer, member] = await state.db.insert(users).values([
    { email: "link-viewer-fixture@example.test", passwordHash: "fixture" },
    { email: "link-member-fixture@example.test", passwordHash: "fixture" },
  ]).returning();
  await state.db.insert(memberships).values([
    { storeId, userId: viewer.id, role: "viewer" },
    { storeId, userId: member.id, role: "member" },
  ]);
  const [viewerSession, memberSession] = await Promise.all([
    issueSession(state.db, viewer.id), issueSession(state.db, member.id),
  ]);
  const authFor = (session: IssuedSession) => ({ session: session.sessionToken, csrf: session.csrfToken });
  const pathname = `/api/stores/${storeId}`;
  const store = { params: Promise.resolve({ storeId }) };

  for (const auth of [firstAuth.cookie, authFor(memberSession)]) {
    const status = await channelRoute(request(`${pathname}/channel`, { auth }), store);
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({ status: { attempt: {
      state: "candidate_recorded", deepLink: `https://t.me/fixture_store_bot?start=${viewerTelegramFixture.storefront}`,
      candidate: { telegramUserId: viewerTelegramFixture.candidateUserId },
    } } });
  }

  const viewerAuth = authFor(viewerSession);
  const viewerChannel = await channelRoute(request(`${pathname}/channel`, { auth: viewerAuth }), store);
  const viewerOverview = await notificationOverviewRoute(request(`${pathname}/notifications`, { auth: viewerAuth }), store);
  for (const result of [viewerChannel, viewerOverview]) {
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    const raw = await result.clone().text();
    for (const marker of Object.values(viewerTelegramFixture)) expect(raw).not.toContain(marker);
  }
  expect(await viewerChannel.json()).toMatchObject({ status: {
    connection: { buyerLink: "https://t.me/fixture_store_bot" },
    attempt: { state: "candidate_recorded", deepLink: null, candidate: null },
  } });
  expect(await viewerOverview.json()).toMatchObject({ overview: {
    attempt: { state: "candidate_recorded", deepLink: null, candidate: null },
  } });

  const viewerPrincipal = { ...f.first.actor.principal, userId: viewer.id };
  const memberPrincipal = { ...f.first.actor.principal, userId: member.id };
  expect(await getNotificationBotStatus(state.db, viewerPrincipal, storeId)).toMatchObject({
    attempt: { state: "candidate_recorded", deepLink: null, candidate: null },
  });
  for (const principal of [f.first.actor.principal, memberPrincipal]) {
    expect(await getNotificationBotStatus(state.db, principal, storeId)).toMatchObject({
      attempt: { state: "candidate_recorded",
        deepLink: `https://t.me/fixture_merchant_bot?start=${viewerTelegramFixture.notification}`,
        candidate: { telegramUserId: viewerTelegramFixture.candidateUserId } },
    });
  }
  expect(state.send).not.toHaveBeenCalled();
});

test("inbox API sorts waiting first, keeps a stable cursor and protects the store boundary", async () => {
  const first = await buyerConversation(f.buyer, { kind: "store" }, "First question");
  const second = await buyerConversation(f.otherBuyer, { kind: "store" }, "Second question");
  await state.db.update(conversations).set({ lastActivityAt: new Date(Date.now() - 60_000) })
    .where(eq(conversations.id, first.message.conversationId));

  const page = await inboxRoute(
    request(`/api/stores/${f.first.storeId}/conversations?limit=1`, { auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId }) },
  );
  expect(page.status).toBe(200);
  const body = await page.json();
  expect(body.waitingForMerchant).toBe(2);
  expect(body.readOnly).toBe(false);
  expect(body.items).toHaveLength(1);
  expect(body.items[0].id).toBe(second.message.conversationId);
  expect(body.readiness).toMatchObject({
    primary: "dashboard",
    buyerReply: { status: "unavailable" },
    deliveryHealth: { failed: 2 },
  });
  expect(body.nextCursor).toEqual(expect.any(String));

  const next = await inboxRoute(
    request(`/api/stores/${f.first.storeId}/conversations?cursor=${encodeURIComponent(body.nextCursor)}`, {
      auth: firstAuth.cookie,
    }),
    { params: Promise.resolve({ storeId: f.first.storeId }) },
  );
  expect(next.status).toBe(200);
  expect((await next.json()).items[0].id).toBe(first.message.conversationId);

  const crossStore = await inboxRoute(
    request(`/api/stores/${f.first.storeId}/conversations`, { auth: secondAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId }) },
  );
  expect(crossStore.status).toBe(403);
  expect((await crossStore.json()).error.code).toBe("forbidden");

  const malformed = await inboxRoute(
    request(`/api/stores/${f.first.storeId}/conversations?cursor=bnVsbA`, { auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId }) },
  );
  expect(malformed.status).toBe(400);

  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", "");
  expect((await inboxRoute(
    request(`/api/stores/${f.first.storeId}/conversations`, { auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId }) },
  )).status).toBe(404);
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", f.first.storeId);
  process.env.CONVERSATIONS_ENABLED = "false";
  const disabled = await inboxRoute(
    request(`/api/stores/${f.first.storeId}/conversations`, { auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId }) },
  );
  expect(disabled.status).toBe(404);
});

test("C05: dashboard reply reaches the buyer immediately without a merchant bot or scheduler", async () => {
  await state.db.delete(notificationBots).where(eq(notificationBots.id, f.first.merchantBot.id));
  const { message } = await buyerConversation(f.buyer);
  const path = `/api/stores/${f.first.storeId}/conversations/${message.conversationId}/messages`;
  const body = {
    text: "هذا رد من لوحة التحكم دون بوت إشعارات",
    parentId: message.id,
    operationKey: randomUUID(),
  };

  const missingCsrf = await messageRoute(
    request(path, { method: "POST", body, auth: firstAuth.cookie, csrf: null }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(missingCsrf.status).toBe(403);
  expect((await missingCsrf.json()).error.code).toBe("csrf_rejected");

  const saved = await messageRoute(
    request(path, { method: "POST", body, auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(saved.status).toBe(200);
  const payload = await saved.json();
  expect(payload.replayed).toBe(false);
  expect(payload.message).toMatchObject({
    senderRole: "merchant",
    parentId: message.id,
    text: body.text,
    delivery: { status: "sent", failure: null },
  });
  expect(payload.conversation.status).toBe("waiting_for_buyer");

  const replay = await messageRoute(
    request(path, { method: "POST", body, auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(replay.status).toBe(200);
  const replayPayload = await replay.json();
  expect(replayPayload.replayed).toBe(true);
  expect(replayPayload.message.id).toBe(payload.message.id);

  const rows = await state.db.select().from(conversationMessages)
    .where(eq(conversationMessages.conversationId, message.conversationId));
  expect(rows).toHaveLength(2);
  const [delivery] = await state.db.select().from(conversationDeliveries)
    .where(eq(conversationDeliveries.messageId, payload.message.id));
  expect(delivery).toMatchObject({ status: "sent", recipientRole: "buyer", attempts: 1 });
  expect(JSON.parse(delivery.destination!)).toMatchObject({
    v: 1, kind: "buyer", connectionId: f.first.storeBot.id,
  });

  expect(state.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    token: "synthetic-store-bot-token",
    chatId: f.first.buyers[0].providerUserId,
    text: expect.stringContaining(body.text),
  }));
  expect(await state.db.select().from(conversationTelegramMessages)
    .where(eq(conversationTelegramMessages.messageId, payload.message.id))).toEqual([
    expect.objectContaining({ viewerRole: "buyer", direction: "delivered", telegramMessageId: "42" }),
  ]);
  const delivered = await detailRoute(
    request(path.replace(/\/messages$/, ""), { auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(delivered.status).toBe(200);
  expect((await delivered.json()).messages.at(-1)).toMatchObject({ delivery: { status: "sent" } });
});

test("protected Staging saves one scoped reply but never sends, requeues or claims Telegram work", async () => {
  const storeId = f.first.storeId;
  const { message } = await buyerConversation(f.buyer);
  const conversationId = message.conversationId;
  const actor = f.first.actor;
  const existingRoute = await state.db.transaction(tx => buyerRelayRoute(tx, storeId, f.buyer.buyerId));
  expect(existingRoute.kind).toBe("relay");
  const { message: queued } = await appendReply(state.db, {
    storeId, actor, conversationId, parentId: message.id, text: "Pending legacy fixture reply",
    source: { kind: "dashboard", operationKey: randomUUID() }, route: existingRoute,
  });
  expect(queued.delivery.status).toBe("pending");

  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true");
  vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID", storeId);
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", storeId);
  try {
    const base = `/api/stores/${storeId}/conversations`;
    const detailPath = `${base}/${conversationId}`;
    const params = { params: Promise.resolve({ storeId, conversationId }) };
    const storeParams = { params: Promise.resolve({ storeId }) };
    const body = { parentId: message.id, text: "Synthetic dashboard reply", operationKey: randomUUID() };

    const inbox = await inboxRoute(request(base, { auth: firstAuth.cookie }), storeParams);
    expect(inbox.status).toBe(200);
    expect(await inbox.json()).toMatchObject({ readiness: { dashboardOnly: true, primary: "dashboard" } });

    const sent = await messageRoute(request(`${detailPath}/messages`, { method: "POST", body, auth: firstAuth.cookie }), params);
    expect(sent.status).toBe(200);
    const result = await sent.json();
    expect(result).toMatchObject({
      replayed: false, message: { text: body.text, delivery: { status: "failed", failure: "no_route" } },
    });
    const replay = await messageRoute(request(`${detailPath}/messages`, { method: "POST", body, auth: firstAuth.cookie }), params);
    expect(await replay.json()).toMatchObject({ replayed: true, message: { id: result.message.id } });

    const latest = await detailRoute(request(detailPath, { auth: firstAuth.cookie }), params);
    expect(await latest.json()).toMatchObject({
      readiness: { dashboardOnly: true, buyerReply: { status: "unavailable" } },
      messages: expect.arrayContaining([expect.objectContaining({ id: result.message.id, text: body.text })]),
    });

    const retry = await retryRoute(request(`${detailPath}/messages/${result.message.id}/retry`, {
      method: "POST", body: { operationKey: randomUUID() }, auth: firstAuth.cookie,
    }), { params: Promise.resolve({ storeId, conversationId, messageId: result.message.id }) });
    expect(retry.status).toBe(503);
    const pairing = await pairingRoute(request(`${base}/telegram-pairing`, {
      method: "POST", body: { action: "test", route: "store_bot" }, auth: firstAuth.cookie,
    }), storeParams);
    expect(pairing.status).toBe(503);
    expect((await schedulerRoute(request("/api/internal/notifications/scheduler", { method: "POST" }))).status).toBe(503);

    const otherStore = f.second.storeId;
    const sibling = await inboxRoute(request(`/api/stores/${otherStore}/conversations`, { auth: secondAuth.cookie }), {
      params: Promise.resolve({ storeId: otherStore }),
    });
    expect(sibling.status).toBe(404);
    expect((await inboxRoute(request(base, { auth: secondAuth.cookie }), storeParams)).status).toBe(403);

    const provider = createTelegramProvider();
    await deliverTelegramConversationMessage(state.db, provider, storeId, queued.id);
    await expect(runTelegramConversationWorker(state.db, provider)).resolves.toBeUndefined();
    const [delivery] = await state.db.select().from(conversationDeliveries)
      .where(eq(conversationDeliveries.messageId, result.message.id));
    expect(delivery).toMatchObject({ destination: null, routeStamp: null, status: "failed", failure: "no_route", attempts: 0 });
    const [old] = await state.db.select().from(conversationDeliveries)
      .where(eq(conversationDeliveries.messageId, queued.id));
    expect(old).toMatchObject({ status: "pending", attempts: 0, claimToken: null });
    expect(state.send).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

test("C17: history pages by immutable seq and close/reopen keeps the transcript", async () => {
  const { message } = await buyerConversation(f.buyer);
  await addSyntheticHistory(message.conversationId, 30);
  const path = `/api/stores/${f.first.storeId}/conversations/${message.conversationId}`;

  const latest = await detailRoute(
    request(`${path}?limit=10`, { auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(latest.status).toBe(200);
  const latestBody = await latest.json();
  expect(latestBody.messages.map((item: { seq: number }) => item.seq)).toEqual(
    Array.from({ length: 10 }, (_, index) => 22 + index),
  );
  expect(latestBody.nextCursor).toEqual(expect.any(String));

  const older = await detailRoute(
    request(`${path}?limit=10&cursor=${encodeURIComponent(latestBody.nextCursor)}`, {
      auth: firstAuth.cookie,
    }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(older.status).toBe(200);
  expect((await older.json()).messages.map((item: { seq: number }) => item.seq)).toEqual(
    Array.from({ length: 10 }, (_, index) => 12 + index),
  );

  const version = latestBody.conversation.version;
  const statusPath = `${path}/status`;
  const closed = await statusRoute(
    request(statusPath, { method: "POST", body: { action: "close", expectedVersion: version }, auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(closed.status).toBe(200);
  expect((await closed.json()).status).toBe("closed");

  const stale = await statusRoute(
    request(statusPath, { method: "POST", body: { action: "reopen", expectedVersion: version }, auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(stale.status).toBe(409);
  expect((await stale.json()).error.code).toBe("stale_revision");

  const reopened = await statusRoute(
    request(statusPath, { method: "POST", body: { action: "reopen", expectedVersion: version + 1 }, auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(reopened.status).toBe(200);
  expect((await reopened.json()).status).toBe("waiting_for_merchant");
  const transcript = await state.db.select({ seq: conversationMessages.seq }).from(conversationMessages)
    .where(eq(conversationMessages.conversationId, message.conversationId))
    .orderBy(conversationMessages.seq);
  expect(transcript).toHaveLength(31);
});

test("C15/C16/C18: cross-store reads, suspended writes and unknown delivery stay explicit", async () => {
  const { message } = await buyerConversation(f.buyer);
  const detailPath = `/api/stores/${f.first.storeId}/conversations/${message.conversationId}`;

  const crossStore = await detailRoute(
    request(detailPath, { auth: secondAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(crossStore.status).toBe(403);

  await state.db.update(conversations).set({ status: "waiting_for_buyer" })
    .where(eq(conversations.id, message.conversationId));
  await state.db.update(conversationDeliveries).set({
    status: "unknown", failure: "ambiguous",
    destination: JSON.stringify({ v: 1, kind: "buyer", chatId: "1000" }),
    routeStamp: "fixture:stamp",
  }).where(eq(conversationDeliveries.messageId, message.id));
  const unknown = await detailRoute(
    request(detailPath, { auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(unknown.status).toBe(200);
  expect((await unknown.json()).messages[0].delivery).toEqual({
    status: "unknown", failure: "ambiguous",
  });

  await state.db.update(stores).set({ status: "suspended" })
    .where(eq(stores.id, f.first.storeId));
  const readOnly = await detailRoute(
    request(detailPath, { auth: firstAuth.cookie }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(readOnly.status).toBe(200);
  expect((await readOnly.json()).readOnly).toBe(true);
  const denied = await messageRoute(
    request(`${detailPath}/messages`, {
      method: "POST",
      body: { text: "blocked", parentId: message.id, operationKey: randomUUID() },
      auth: firstAuth.cookie,
    }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(denied.status).toBe(403);
  expect((await denied.json()).error.code).toBe("store_suspended");
});

test("a draft store can read history but neither inbox nor thread advertises write access", async () => {
  const { message } = await buyerConversation(f.buyer);
  await state.db.update(stores).set({ status: "draft" }).where(eq(stores.id, f.first.storeId));
  const scope = { storeId: f.first.storeId };
  const path = `/api/stores/${scope.storeId}/conversations`;
  const detailPath = `${path}/${message.conversationId}`;
  const auth = { auth: firstAuth.cookie };
  const [inbox, thread] = await Promise.all([
    inboxRoute(request(path, auth), { params: Promise.resolve(scope) }),
    detailRoute(request(detailPath, auth), {
      params: Promise.resolve({ ...scope, conversationId: message.conversationId }),
    }),
  ]);
  for (const response of [inbox, thread]) {
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ readOnly: true, readOnlyReason: "draft" });
  }
});

test("C22: dashboard text stays plain, bounded, and escapes nothing at the API boundary", async () => {
  const { message } = await buyerConversation(f.buyer);
  const path = `/api/stores/${f.first.storeId}/conversations/${message.conversationId}/messages`;
  const text = "<script>alert('xss')</script>\nسطر ثانٍ";
  const saved = await messageRoute(
    request(path, {
      method: "POST",
      body: { text, parentId: message.id, operationKey: randomUUID() },
      auth: firstAuth.cookie,
    }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(saved.status).toBe(200);
  expect((await saved.json()).message.text).toBe(text);

  const tooLong = await messageRoute(
    request(path, {
      method: "POST",
      body: { text: "a".repeat(1501), parentId: message.id, operationKey: randomUUID() },
      auth: firstAuth.cookie,
    }),
    { params: Promise.resolve({ storeId: f.first.storeId, conversationId: message.conversationId }) },
  );
  expect(tooLong.status).toBe(400);
  expect((await tooLong.json()).error.code).toBe("invalid_input");
});

test("dashboard retries only the original failed reply once per explicit request and keeps the prior audit", async () => {
  const { message } = await buyerConversation(f.buyer);
  const storeId = f.first.storeId;
  const conversationId = message.conversationId;
  const replyPath = `/api/stores/${storeId}/conversations/${conversationId}/messages`;
  state.send.mockRejectedValueOnce(new TelegramProviderError("provider_rejected"))
    .mockRejectedValueOnce(new TelegramProviderError("bot_blocked"));
  const sent = await messageRoute(request(replyPath, { method: "POST", auth: firstAuth.cookie, body: {
    parentId: message.id, text: "Keep the original reply", operationKey: randomUUID(),
  } }), { params: Promise.resolve({ storeId, conversationId }) });
  expect(sent.status).toBe(200);
  const original = (await sent.json()).message;
  expect(original).toMatchObject({ canRetryDelivery: true, delivery: { status: "failed", failure: "rejected" } });
  const [before] = await state.db.select().from(conversationDeliveries)
    .where(eq(conversationDeliveries.messageId, original.id));
  const key = randomUUID();
  const retry = (operationKey = key, messageId = original.id) => retryRoute(
    request(`${replyPath}/${messageId}/retry`, { method: "POST", auth: firstAuth.cookie, body: { operationKey } }),
    { params: Promise.resolve({ storeId, conversationId, messageId }) },
  );

  const first = await retry();
  expect(first.status).toBe(200);
  expect(await first.json()).toMatchObject({
    queued: true, replayed: false, message: { id: original.id, delivery: { status: "failed", failure: "blocked" } },
  });
  const replay = await retry();
  expect(await replay.json()).toMatchObject({
    queued: false, replayed: true, message: { id: original.id, delivery: { status: "failed", failure: "blocked" } },
  });
  expect(state.send).toHaveBeenCalledTimes(2);
  expect((await retry(key, message.id)).status).toBe(409);
  const next = await retry(randomUUID());
  expect(await next.json()).toMatchObject({
    queued: true, replayed: false, message: { id: original.id, parentId: message.id, delivery: { status: "sent" } },
  });
  expect(state.send).toHaveBeenCalledTimes(3);
  const [after] = await state.db.select().from(conversationDeliveries)
    .where(eq(conversationDeliveries.messageId, original.id));
  expect(after).toMatchObject({ id: before.id, expiresAt: before.expiresAt, attempts: 3, status: "sent" });
  expect(await state.db.select().from(conversationMessages).where(eq(conversationMessages.conversationId, conversationId)))
    .toHaveLength(2);
  const operation = await state.db.select().from(operationKeys).where(eq(operationKeys.key, key));
  expect(operation[0].result).toMatchObject({
    conversationId, messageId: original.id, previousAttempts: 1, previousFailure: "rejected",
  });
});

test("dashboard delivery retry is inert for uncertain, expired and exhausted delivery and rejects unauthorized writes", async () => {
  const { message } = await buyerConversation(f.buyer);
  const storeId = f.first.storeId;
  const conversationId = message.conversationId;
  const replyPath = `/api/stores/${storeId}/conversations/${conversationId}/messages`;
  state.send.mockRejectedValueOnce(new TelegramProviderError("ambiguous"));
  const sent = await messageRoute(request(replyPath, { method: "POST", auth: firstAuth.cookie, body: {
    parentId: message.id, text: "Unknown delivery", operationKey: randomUUID(),
  } }), { params: Promise.resolve({ storeId, conversationId }) });
  const original = (await sent.json()).message;
  const retry = (options: { auth?: typeof firstAuth.cookie; csrf?: string | null; messageId?: string } = {}) => {
    const messageId = options.messageId ?? original.id;
    return retryRoute(request(`${replyPath}/${messageId}/retry`, {
      method: "POST", auth: options.auth ?? firstAuth.cookie, csrf: options.csrf, body: { operationKey: randomUUID() },
    }), { params: Promise.resolve({ storeId, conversationId, messageId }) });
  };
  expect((await retry({ csrf: null })).status).toBe(403);
  expect((await retry({ auth: secondAuth.cookie })).status).toBe(403);
  expect((await retry({ messageId: message.id })).status).toBe(404);
  expect(await (await retry()).json()).toMatchObject({
    queued: false, message: { delivery: { status: "unknown", failure: "ambiguous" } },
  });
  const where = eq(conversationDeliveries.messageId, original.id);
  await state.db.update(conversationDeliveries).set({ status: "failed", failure: "rejected", expiresAt: new Date(0) }).where(where);
  const expired = await (await retry()).json();
  expect(expired.queued).toBe(false);
  expect(expired.message.canRetryDelivery).toBeUndefined();
  await state.db.update(conversationDeliveries).set({ attempts: 5, expiresAt: new Date(Date.now() + 60_000) }).where(where);
  const exhausted = await (await retry()).json();
  expect(exhausted.queued).toBe(false);
  expect(exhausted.message.canRetryDelivery).toBeUndefined();
  await state.db.update(conversationDeliveries).set({ attempts: 1 }).where(where);
  await state.db.update(stores).set({ status: "draft" }).where(eq(stores.id, storeId));
  expect((await retry()).status).toBe(409);
  await state.db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeId));
  expect((await retry()).status).toBe(403);
  await state.db.update(stores).set({ status: "active" }).where(eq(stores.id, storeId));
  await state.db.update(conversations).set({ status: "closed", closedAt: new Date() })
    .where(eq(conversations.id, conversationId));
  expect((await retry()).status).toBe(409);
  expect(state.send).toHaveBeenCalledTimes(1);
});
