import { afterEach, describe, expect, it, vi } from "vitest";
import {
  confirmRecipientPairing, consentToPairedRecipient, getRecipientPairingStatus, issueRecipientPairing, observeRecipientPairing,
  registerExistingOwnerProof, revokeTelegramRecipient, setTelegramRecipientPreference, testRecipientBinding,
  type PairingTransaction, type RecipientPairingPort,
} from "../../src/modules/channels/conversations/pairing";
import {
  authorizeMerchantReply, getRecipientEligibility, resolveRecipient, resolveRecipientFallback, revalidateRecipient,
  type BotActivation, type MerchantReplyReference, type RecipientBinding, type RecipientReader, type RecipientState,
} from "../../src/modules/channels/conversations/recipients";
import { assertReturnPath } from "../../src/http/return-path";
import { deliveredConversationKeyboard, merchantConversationDashboardUrl } from "../../src/modules/channels/conversations/relay-copy";
import { sendConversationReply } from "../../src/modules/channels/conversations/reply-delivery";
import { createTelegramProvider } from "../../src/modules/channels/telegram-api";
import { sendTelegramDelivery } from "../../src/modules/channels/telegram-provider";
import { parseTelegramUpdate, type TelegramUpdate } from "../../src/modules/channels/telegram-update";

const activatedAt = new Date("2026-12-05T00:00:00Z");
const now = new Date("2026-12-05T00:01:00Z");
const scope = { storeId: "store-one", ownerUserId: "owner-one" };
const merchant = {
  storeId: scope.storeId, route: "notification_bot", botId: "merchant-bot", providerBotId: "42",
  activationStamp: "merchant-6", activatedAt, generation: 6, username: "merchant_bot",
} as const;
const store = {
  storeId: scope.storeId, route: "store_bot", botId: "store-bot", providerBotId: "43",
  activationStamp: "store-activation", activatedAt, generation: null, username: "store_bot",
} as const;
const chat = {
  chat: { id: "1234567", type: "private" },
  from: { id: "1234567", isBot: false, username: null, displayName: null },
} as const;
const endpoint = { telegramChatId: chat.chat.id, telegramUserId: chat.from.id };
const consent = true as const;
const sent = { status: "sent", messageId: 34 } as const;

function bindingFor(bot: BotActivation): RecipientBinding {
  return {
    ...bot, ...endpoint, id: bot.botId + "-binding",
    ownerUserId: scope.ownerUserId, verifiedAt: now, consentedAt: now, testedAt: now, revokedAt: null,
  };
}

function routing() {
  const binding = bindingFor(merchant);
  const endpoints = [
    { activeBot: merchant as BotActivation, binding, ownerActive: true },
    { activeBot: store as BotActivation, binding: bindingFor(store), ownerActive: true },
  ];
  const state: RecipientState = {
    storeId: scope.storeId, storeUsable: true, featureEnabled: true,
    preference: { storeId: scope.storeId, enabled: true, storeBotFallbackEnabled: true }, endpoints,
  };
  const reader: RecipientReader = { loadRecipientState: vi.fn(async () => state) };
  const reference: MerchantReplyReference = {
    ...merchant, role: "merchant", bindingId: binding.id,
    telegramChatId: chat.chat.id,
  };
  return { reader, state, endpoints, reference };
}

type Challenge = NonNullable<Awaited<ReturnType<PairingTransaction["loadChallenge"]>>>;

function pairing() {
  let challenge: Challenge | null = null;
  let binding: RecipientBinding | null = null;
  let preference = { storeId: scope.storeId, enabled: true, storeBotFallbackEnabled: true };
  let activeBot = { ...store } as BotActivation & { username: string };
  let activeOwner = true;
  let databaseNow = now;
  let evidence: Awaited<ReturnType<PairingTransaction["loadOwnerEvidence"]>> = null;
  let bindingRevision = 0;
  let queue = Promise.resolve();
  const tx: PairingTransaction = {
    ownerIsActive: async (owner) => activeOwner && owner.ownerUserId === scope.ownerUserId && owner.storeId === scope.storeId,
    loadActiveBot: async (id, route) => id === scope.storeId && route === activeBot.route ? activeBot : null,
    loadFeatureEnabled: async () => true,
    loadPreference: async () => preference,
    loadOwnerEvidence: async () => evidence,
    setPreference: async ({ enabled, storeBotFallbackEnabled }) => {
      preference = { ...preference, enabled, storeBotFallbackEnabled };
      if (!enabled && challenge && challenge.state !== "consumed") challenge = { ...challenge, state: "cancelled" };
    },
    insertChallenge: async (input) => {
      challenge = { ...input, id: "attempt", state: "awaiting_telegram", candidate: null, confirmationHash: null, confirmedAt: null };
      return { id: challenge.id };
    },
    loadChallenge: async (storeId, key) => challenge?.storeId === storeId && (
      "id" in key ? key.id === challenge.id : key.secretHash === challenge.secretHash
    ) ? challenge : null,
    observeChallenge: async (expected, candidate, confirmationHash) => {
      if (challenge?.secretHash !== expected.secretHash || challenge.state !== "awaiting_telegram" || challenge.expiresAt <= databaseNow) return false;
      challenge = { ...challenge, state: "awaiting_confirmation", candidate, confirmationHash };
      return true;
    },
    consumeChallenge: async (expected, confirmedAt) => {
      if (challenge?.secretHash !== expected.secretHash || challenge.state !== "awaiting_confirmation" || challenge.expiresAt <= databaseNow) return false;
      challenge = { ...challenge, state: "consumed", confirmedAt };
      return true;
    },
    writeBinding: async (value) => {
      bindingRevision += 1;
      binding = { ...value, id: `store-binding-${bindingRevision}`, revokedAt: null };
    },
    loadBinding: async () => binding,
    markTested: async (expected, testedAt) => {
      if (binding?.id !== expected.id || binding.revokedAt) return false;
      binding = { ...binding, testedAt };
      return true;
    },
    revokeRoute: async (_storeId, _route, revokedAt) => {
      if (binding) binding = { ...binding, revokedAt };
      if (challenge && challenge.state !== "consumed") challenge = { ...challenge, state: "cancelled" };
    },
  };
  const port: RecipientPairingPort = {
    transaction<T>(callback: (transaction: PairingTransaction) => Promise<T>) {
      const result = queue.then(() => callback(tx));
      queue = result.then(() => undefined, () => undefined);
      return result;
    },
  };
  const reader: RecipientReader = {
    loadRecipientState: async () => ({
      storeId: scope.storeId, storeUsable: true, featureEnabled: true,
      preference, endpoints: [{ activeBot, binding, ownerActive: activeOwner }],
    }),
  };
  return {
    port, reader, challenge: () => challenge,
    setDatabaseNow: (value: Date) => { databaseNow = value; },
    setOwner: (active: boolean) => { activeOwner = active; },
    setBot: (bot: typeof activeBot) => { activeBot = bot; },
    setEvidence: (value: typeof evidence) => { evidence = value; },
  };
}

function startUpdate(payload: string): TelegramUpdate {
  return { updateId: 15, callbackQuery: null, message: {
    ...chat, messageId: 61, text: "/start " + payload, mediaKind: null, fileId: null,
  } };
}

async function issue(port: RecipientPairingPort) {
  const issued = await issueRecipientPairing(port, { ...scope, route: store.route }, now);
  if (!issued) throw new Error("fixture did not issue a challenge");
  return { ...issued, payload: new URL(issued.url).searchParams.get("start")! };
}

describe("verified Telegram recipients", () => {
  it("prefers Merchant Bot, reports redacted eligibility and uses Store Bot only if eligible", async () => {
    const { reader, endpoints, state } = routing();
    expect(await resolveRecipient(reader, scope.storeId)).toMatchObject({ route: "notification_bot" });
    expect(await getRecipientEligibility(reader, scope.storeId)).toEqual({
      primary: "notification_bot", notificationBot: "ready", storeBot: "ready",
    });
    const policy = state.preference;
    state.preference = null;
    expect(await resolveRecipient(reader, scope.storeId)).toMatchObject({ route: "notification_bot" });
    endpoints[0].activeBot = { ...merchant, generation: 7 };
    expect(await resolveRecipient(reader, scope.storeId)).toBeNull();
    state.preference = policy;
    endpoints[1].binding.testedAt = null; // Legacy Store Bot proof is valid without outbound test.
    expect(await resolveRecipient(reader, scope.storeId)).toMatchObject({ route: "store_bot" });
    endpoints[1].binding.revokedAt = now;
    expect(await resolveRecipient(reader, scope.storeId)).toBeNull();
  });

  it("preserves explicit replies on an authorized non-primary route and rejects buyer or forged context", async () => {
    const { reader, reference } = routing();
    const storeReference = {
      ...reference, ...store, bindingId: bindingFor(store).id,
    };
    expect(await authorizeMerchantReply(reader, store, chat, storeReference)).toEqual({ actorUserId: scope.ownerUserId });
    expect(await authorizeMerchantReply(reader, store, chat, null)).toBeNull();
    expect(await authorizeMerchantReply(reader, store, chat, { ...storeReference, storeId: "other" })).toBeNull();
    expect(await authorizeMerchantReply(reader, merchant, chat, storeReference)).toBeNull();
    expect(await authorizeMerchantReply(reader, store, { ...chat, from: { ...chat.from, id: "9999" } }, storeReference)).toBeNull();
  });

  it("rechecks current store, membership, consent and the planned binding before a send or action", async () => {
    const { reader, state, endpoints, reference } = routing();
    const planned = (await resolveRecipient(reader, scope.storeId))!;
    expect(await revalidateRecipient(reader, planned)).toEqual(planned);
    endpoints[0].ownerActive = false;
    expect(await authorizeMerchantReply(reader, merchant, chat, reference)).toBeNull();
    expect(await revalidateRecipient(reader, planned)).toBeNull();
    endpoints[0].ownerActive = true;
    endpoints[0].binding.revokedAt = now;
    expect(await authorizeMerchantReply(reader, merchant, chat, reference)).toBeNull();
    expect(await resolveRecipient(reader, scope.storeId)).toMatchObject({ route: "store_bot" });
    endpoints[0].binding = { ...bindingFor(merchant), id: "new-binding" };
    expect(await authorizeMerchantReply(reader, merchant, chat, reference)).toBeNull();
    expect(await revalidateRecipient(reader, planned)).toBeNull();
    state.storeUsable = false;
    expect(await resolveRecipient(reader, scope.storeId)).toBeNull();
  });

  it("permits one fallback candidate only for explicit unreachable primary and honors global opt-out", async () => {
    const { reader, state, endpoints } = routing();
    const primary = (await resolveRecipient(reader, scope.storeId))!;
    expect(await resolveRecipientFallback(reader, primary, { status: "unknown" })).toBeNull();
    expect(await resolveRecipientFallback(reader, primary, { status: "safe_retry", retryAfterSeconds: 7 })).toBeNull();
    expect(await resolveRecipientFallback(reader, primary, { status: "permanent_failure", fallbackAllowed: false })).toBeNull();
    const failure = { status: "permanent_failure", fallbackAllowed: true } as const;
    const fallback = (await resolveRecipientFallback(reader, primary, failure))!;
    expect(fallback.route).toBe("store_bot");
    expect(await resolveRecipientFallback(reader, fallback, failure)).toBeNull();
    endpoints[1].binding = { ...bindingFor(store), telegramUserId: "777", telegramChatId: "777" };
    expect(await resolveRecipientFallback(reader, primary, failure)).toBeNull();
    state.preference!.enabled = false;
    expect(await resolveRecipientFallback(reader, primary, failure)).toBeNull();
    expect(await revalidateRecipient(reader, fallback)).toBeNull();
  });

  it("uses current definitive reachability evidence when deciding a new message", async () => {
    const { state, reader, endpoints, reference } = routing();
    const planned = (await resolveRecipient(reader, scope.storeId))!;
    state.endpoints = [{ ...endpoints[0], deliveryUnreachable: true }, endpoints[1]];
    expect(await getRecipientEligibility(reader, scope.storeId)).toMatchObject({ primary: "store_bot", notificationBot: "unavailable" });
    expect(await revalidateRecipient(reader, planned)).toBeNull();
    expect(await authorizeMerchantReply(reader, merchant, chat, reference)).toEqual({ actorUserId: scope.ownerUserId });
  });
});

describe("pairing through an existing active bot", () => {
  it("checks purpose, active bot and private non-bot sender and consumes once under racing confirmations", async () => {
    const { port, challenge, reader } = pairing();
    const issued = await issue(port);
    expect(issued.url).toContain("https://t.me/store_bot?start=conv_");
    expect(challenge()!.secretHash).not.toContain(issued.payload);
    const update = startUpdate(issued.payload);
    expect(await observeRecipientPairing(port, merchant, update, now)).toBe("denied");
    expect(await observeRecipientPairing(port, { ...store, storeId: "other" }, update, now)).toBe("denied");
    expect(await observeRecipientPairing(port, { ...store, activationStamp: "old" }, update, now)).toBe("denied");
    expect(await observeRecipientPairing(port, store, startUpdate(issued.payload.slice(5)), now)).toBe("unmatched");
    expect(await observeRecipientPairing(port, store, { ...update, message: { ...update.message!, chat: { id: "85", type: "private" } } }, now)).toBe("denied");
    expect(await observeRecipientPairing(port, store, { ...update, message: { ...update.message!, from: { ...chat.from, isBot: true } } }, now)).toBe("denied");
    const observed = await observeRecipientPairing(port, store, update, now);
    if (typeof observed === "string") throw new Error("Expected private evidence");
    expect(challenge()!.confirmationHash).not.toBe(observed.confirmationCode);
    const pairingInput = { ...scope, id: issued.id, route: store.route };
    expect(await getRecipientPairingStatus(port, pairingInput, now)).toEqual({
      status: "awaiting_confirmation", telegramUserIdSuffix: "4567",
    });
    const confirmation = { ...pairingInput, confirmationCode: observed.confirmationCode };
    expect(await confirmRecipientPairing(port, { ...confirmation, ownerUserId: "staff" }, now)).toBe(false);
    expect(await confirmRecipientPairing(port, { ...confirmation, confirmationCode: "a".repeat(22) }, now)).toBe(false);
    expect(await Promise.all([
      confirmRecipientPairing(port, confirmation, now),
      confirmRecipientPairing(port, confirmation, now),
    ])).toEqual([true, false]);
    expect(await observeRecipientPairing(port, store, update, now)).toBe("denied");
    expect(await getRecipientEligibility(reader, scope.storeId)).toMatchObject({ primary: "dashboard", storeBot: "unpaired" });
    expect(await consentToPairedRecipient(port, { ...pairingInput, consent }, now)).toBe(true);
    expect(await testRecipientBinding(port, { ...scope, route: store.route }, async () => sent, () => now)).toEqual(sent);
    expect(await resolveRecipient(reader, scope.storeId)).toMatchObject({ route: store.route });
  });

  it("rejects expired and opt-out-invalidated tokens and allows retry with a new token", async () => {
    const { port } = pairing();
    const first = await issue(port);
    expect(await observeRecipientPairing(port, store, startUpdate(first.payload), first.expiresAt)).toBe("denied");
    expect(await setTelegramRecipientPreference(port, { ...scope, enabled: false, storeBotFallbackEnabled: false }, now)).toBe(true);
    expect(await issueRecipientPairing(port, { ...scope, route: store.route }, now)).toBeNull();
    expect(await setTelegramRecipientPreference(port, { ...scope, enabled: true, storeBotFallbackEnabled: true }, now)).toBe(true);
    expect(await observeRecipientPairing(port, store, startUpdate(first.payload), now)).toBe("denied");
    const second = await issue(port);
    expect(second.payload).not.toBe(first.payload);
    const observed = await observeRecipientPairing(port, store, startUpdate(second.payload), now);
    if (typeof observed === "string") throw new Error("Expected private evidence");
    await revokeTelegramRecipient(port, { ...scope, route: store.route }, now);
    expect(await confirmRecipientPairing(port, { ...scope, route: store.route, id: second.id, ...observed }, now)).toBe(false);
  });

  it("denies observation or consumption once the storage clock reaches expiry", async () => {
    const fixture = pairing();
    const item = await issue(fixture.port);
    fixture.setDatabaseNow(item.expiresAt);
    expect(await observeRecipientPairing(fixture.port, store, startUpdate(item.payload), now)).toBe("denied");
    fixture.setDatabaseNow(now);
    const observed = await observeRecipientPairing(fixture.port, store, startUpdate(item.payload), now);
    if (typeof observed === "string") throw new Error("Expected private evidence");
    fixture.setDatabaseNow(item.expiresAt);
    expect(await confirmRecipientPairing(fixture.port, {
      ...scope, route: store.route, id: item.id, ...observed,
    }, now)).toBe(false);
  });

  it("pairs the existing Notification Bot and still requires explicit recipient consent", async () => {
    const fixture = pairing();
    fixture.setBot(merchant);
    const input = { ...scope, route: merchant.route };
    const issued = (await issueRecipientPairing(fixture.port, input, now))!;
    const payload = new URL(issued.url).searchParams.get("start")!;
    const observed = await observeRecipientPairing(fixture.port, merchant, startUpdate(payload), now);
    if (typeof observed === "string") throw new Error("Expected private evidence");
    expect(await consentToPairedRecipient(fixture.port, { ...input, id: issued.id, consent }, now)).toBe(false);
    expect(await confirmRecipientPairing(fixture.port, { ...input, id: issued.id, ...observed }, now)).toBe(true);
    expect(await resolveRecipient(fixture.reader, scope.storeId)).toBeNull();
    expect(await consentToPairedRecipient(fixture.port, { ...input, id: issued.id, consent }, now)).toBe(true);
    expect(await resolveRecipient(fixture.reader, scope.storeId)).toMatchObject({ route: merchant.route });
  });

  it("does not attach a forwarded link from another private user when the owner account is known", async () => {
    const { port, setEvidence } = pairing();
    setEvidence({
      ...scope, ...endpoint, source: "confirmed_link", botId: store.botId,
      providerBotId: store.providerBotId, privateChatActivationStamp: store.activationStamp, revoked: false,
    });
    const item = await issue(port);
    const update = startUpdate(item.payload);
    const wrongUser = { ...update.message!, chat: { id: "900", type: "private" } as const, from: { ...chat.from, id: "900" } };
    expect(await observeRecipientPairing(port, store, { ...update, message: wrongUser }, now)).toBe("denied");
    expect(await observeRecipientPairing(port, store, update, now)).toMatchObject({ status: "observed" });
  });

  it("requires current owner evidence and fences a test completing after revocation or rotation", async () => {
    const fixture = pairing();
    const proof = {
      ...scope, ...endpoint, source: "managed_owner" as const, botId: store.botId,
      providerBotId: store.providerBotId, privateChatActivationStamp: store.activationStamp, revoked: false,
    };
    fixture.setEvidence({ ...proof, privateChatActivationStamp: "old-activation" });
    expect(await registerExistingOwnerProof(fixture.port, { ...scope, route: store.route, consent }, now)).toBe(false);
    fixture.setEvidence(proof);
    fixture.setOwner(false);
    expect(await registerExistingOwnerProof(fixture.port, { ...scope, route: store.route, consent }, now)).toBe(false);
    fixture.setOwner(true);
    for (const revoke of [true, false]) {
      expect(await registerExistingOwnerProof(fixture.port, { ...scope, route: store.route, consent }, now)).toBe(true);
      expect(await testRecipientBinding(fixture.port, { ...scope, route: store.route }, async () => {
        if (revoke) {
          await revokeTelegramRecipient(fixture.port, { ...scope, route: store.route }, now);
        } else {
          fixture.setBot({ ...store, activationStamp: "new-activation" });
        }
        return sent;
      }, () => now)).toEqual({ status: "sent_binding_changed" });
      expect(await resolveRecipient(fixture.reader, scope.storeId)).toBeNull();
    }
  });
});

describe("Telegram conversation reply transport", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("retains only the native reply ID of a private same-chat update", () => {
    const input = {
      message_id: 80, chat: { id: 1234567, type: "private" },
      from: { id: 1234567, is_bot: false, first_name: "Buyer" }, text: "Hi",
    };
    const parent = { ...input, message_id: 9, text: "Untrusted parent body" };
    const parse = (reply: unknown) => parseTelegramUpdate(JSON.stringify({
      update_id: 1, message: { ...input, reply_to_message: reply },
    })).message;
    expect(parse(parent)).toMatchObject({ replyToMessageId: 9 });
    expect(JSON.stringify(parse(parent))).not.toContain(parent.text);
    expect(parse({ ...parent, chat: { id: 234, type: "private" } })).not.toHaveProperty("replyToMessageId");
    expect(parse({ ...parent, message_id: 0 })).not.toHaveProperty("replyToMessageId");
  });

  it("serializes modern reply options and a single ForceReply or inline keyboard", async () => {
    const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => Response.json({
      ok: true, result: { message_id: 34 },
    }));
    vi.stubGlobal("fetch", fetch);
    const provider = createTelegramProvider();
    const input = { chatId: "1234567", token: "synthetic", text: "<b>plain</b>", replyToMessageId: 9 };
    expect(await sendTelegramDelivery(provider, { ...input, forceReply: { placeholder: "Reply" } })).toEqual(sent);
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({
      chat_id: "1234567", text: "<b>plain</b>", reply_parameters: { message_id: 9, allow_sending_without_reply: false },
      link_preview_options: { is_disabled: true }, reply_markup: { force_reply: true, input_field_placeholder: "Reply" },
    });
    expect(await sendTelegramDelivery(provider, { ...input, keyboard: [[{ text: "Reply", callbackData: "conv:r" }]] })).toEqual(sent);
    expect(JSON.parse(fetch.mock.calls[1][1].body as string).reply_markup).toEqual({
      inline_keyboard: [[{ text: "Reply", callback_data: "conv:r" }]],
    });
    expect(await sendTelegramDelivery(provider, { ...input, forceReply: { placeholder: "x".repeat(65) } })).toEqual({
      status: "permanent_failure", fallbackAllowed: false,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [400, "Bad Request: chat not found", { status: "permanent_failure", fallbackAllowed: true }],
    [403, "Forbidden: bot was blocked by the user", { status: "permanent_failure", fallbackAllowed: true, blocked: true }],
    [400, "Bad Request: message to be replied not found", { status: "reply_anchor_missing" }],
    [429, "Too Many Requests: retry after 7", { status: "safe_retry", retryAfterSeconds: 7 }],
    [500, "Server error", { status: "unknown" }],
  ])("classifies explicit Telegram %s response %s", async (status, description, outcome) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      ok: false, error_code: status, description, parameters: { retry_after: 7 },
    }, { status })));
    expect(await sendTelegramDelivery(createTelegramProvider(), {
      token: "synthetic", chatId: "1234567", text: "text", replyToMessageId: 9,
    })).toEqual(outcome);
  });

  it("keeps timeout, non-Telegram and malformed success responses unknown", async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockResolvedValueOnce(new Response("rate limit", { status: 429 }))
      .mockResolvedValueOnce(Response.json({ ok: false }, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: {} }));
    vi.stubGlobal("fetch", fetch);
    for (let i = 0; i < 4; i++) {
      expect(await sendTelegramDelivery(createTelegramProvider(), {
        token: "synthetic", chatId: "1234567", text: "text",
      })).toEqual({ status: "unknown" });
    }
  });

  it("uses an excerpt on wrong bot or deleted anchor and fences the second network attempt", async () => {
    const missing = () => Response.json({
      ok: false, error_code: 400, description: "Bad Request: message to be replied not found",
    }, { status: 400 });
    const ok = () => Response.json({ ok: true, result: { message_id: 34 } });
    const fetch = vi.fn()
      .mockImplementationOnce(async () => ok())
      .mockImplementationOnce(async () => missing())
      .mockImplementationOnce(async () => missing())
      .mockImplementationOnce(async () => ok());
    vi.stubGlobal("fetch", fetch);
    const destination = { ...store, telegramChatId: "1234567" };
    const input = { text: "x".repeat(1500) };
    const parent = { anchor: { ...destination, messageId: 35 }, excerpt: "Parent" };
    const begin = vi.fn(async (phase) => phase === "initial" ? "synthetic" : null);
    const provider = createTelegramProvider();
    expect(await sendConversationReply(provider, destination, input, {
      ...parent, anchor: { ...merchant, telegramChatId: "1234567", messageId: 35 },
    }, begin)).toEqual(sent);
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ text: "«Parent»\n\n" + input.text });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toHaveProperty("reply_parameters");
    expect(await sendConversationReply(provider, destination, input, parent, begin)).toEqual({ status: "safe_retry", retryAfterSeconds: null });
    expect(begin).toHaveBeenLastCalledWith("reply_anchor_missing");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await sendConversationReply(provider, destination, input, parent, async () => "synthetic")).toEqual(sent);
    expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({ reply_parameters: { message_id: 35 } });
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toMatchObject({ text: "«Parent»\n\n" + input.text });
  });
});


describe("merchant conversation dashboard links", () => {
  const origin = "https://nokmel.example";
  const storeId = "7a5617bd-4fcb-46ca-af46-66e9685812e3";
  const conversationId = "c0d5e052-3bc2-494e-955f-ef78bc0f86af";

  it.each([
    ["ar", "فتح في لوحة التاجر"],
    ["en", "Open in merchant dashboard"],
  ] as const)("preserves the authenticated %s destination and keeps buyer actions unchanged", (locale, text) => {
    const url = merchantConversationDashboardUrl(origin, locale, storeId, conversationId);
    expect(url).toBe(`${origin}/${locale}/app/stores/${storeId}/conversations/${conversationId}`);
    const destination = new URL(url!);
    expect(assertReturnPath(destination.pathname, locale)).toBe(destination.pathname);
    expect(destination.search).toBe("");
    expect(destination.hash).toBe("");
    const existing = deliveredConversationKeyboard(locale, "merchant", "https://t.me/fixture_bot");
    expect(deliveredConversationKeyboard(locale, "merchant", "https://t.me/fixture_bot", url))
      .toEqual([...existing, [{ text, url }]]);
    expect(deliveredConversationKeyboard(locale, "buyer", "https://t.me/fixture_bot", url))
      .toEqual(deliveredConversationKeyboard(locale, "buyer", "https://t.me/fixture_bot"));
  });

  it.each([
    undefined, "", "http://127.0.0.1:3000", "http://nokmel.example", "//nokmel.example",
    "https://user:password@nokmel.example", "https://nokmel.example/path",
    "https://nokmel.example/?next=https://other.example", "https://nokmel.example/#fragment",
  ])("omits the extra link without stopping delivery for invalid APP_ORIGIN %s", (value) => {
    const url = merchantConversationDashboardUrl(value, "en", storeId, conversationId);
    expect(url).toBeUndefined();
    expect(deliveredConversationKeyboard("en", "merchant", undefined, url)).toEqual([
      [{ text: "↩ Reply to customer", callbackData: "cv:r", style: "success" }],
      [{ text: "View conversation", callbackData: "cv:h" }],
    ]);
  });

  it("rejects malformed route identifiers instead of constructing a destination", () => {
    expect(merchantConversationDashboardUrl(origin, "ar", "../admin", conversationId)).toBeUndefined();
    expect(merchantConversationDashboardUrl(origin, "ar", storeId, `${conversationId}?token=fixture`)).toBeUndefined();
  });
});
