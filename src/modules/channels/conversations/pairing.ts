import { generateChannelSecret, hashChannelSecret } from "../secret-box";
import type { TelegramDeliveryResult } from "../telegram-provider";
import type { TelegramUpdate } from "../telegram-update";
import {
  privateEndpoint, sameActivation,
  type BotActivation, type RecipientBinding, type RecipientConsent, type RecipientPreference,
  type RecipientRoute, type TelegramEndpoint,
} from "./recipients";

const START_PREFIX = "conv_";
const START_PATTERN = /^\/start(?:@[A-Za-z0-9_]+)?\s+(conv_[A-Za-z0-9_-]{43})$/;
const CHALLENGE_TTL_MS = 10 * 60 * 1000;

type ActivePairingBot = BotActivation & { username: string };
type OwnerInput = { storeId: string; ownerUserId: string };

type NewChallenge = BotActivation & OwnerInput & {
  secretHash: string;
  preferenceVersion: number;
  expectedTelegramUserId: string | null;
  expiresAt: Date;
};

type Challenge = NewChallenge & {
  id: string;
  version: number;
  state: "awaiting_telegram" | "awaiting_confirmation" | "consumed" | "cancelled";
  candidate: TelegramEndpoint | null;
};

type NewBinding = BotActivation & OwnerInput & TelegramEndpoint & RecipientConsent & {
  preferenceVersion: number;
  confirmedAt: Date;
};

export type ExistingOwnerEvidence = {
  source: "confirmed_link" | "managed_owner";
  storeId: string;
  botId: string;
  providerBotId: string;
  ownerUserId: string;
  telegramUserId: string;
  telegramChatId: string;
  // Both sources require private chat activity tied to the current activation.
  // For a confirmed link this is the confirmed attempt's matching activation.
  privateChatActivationStamp: string;
  revoked: boolean;
};

export type PairingTransaction = {
  // Reads lock eligibility, membership, active generation, preference and row
  // state as applicable. Every write below is an atomic versioned transition.
  ownerIsActive(input: OwnerInput): Promise<boolean>;
  loadActiveBot(storeId: string, route: RecipientRoute): Promise<ActivePairingBot | null>;
  loadFeatureEnabled(storeId: string): Promise<boolean>;
  loadPreference(storeId: string): Promise<RecipientPreference | null>;
  loadOwnerEvidence(bot: BotActivation, ownerUserId: string): Promise<ExistingOwnerEvidence | null>;
  // Issuance cancels other pending challenges for the same store/route.
  insertChallenge(challenge: NewChallenge): Promise<{ id: string }>;
  // Challenge lookup is non-locking. Observe and consume check challenge ID,
  // version, state and expiry in their CAS using the database wall clock after
  // acquiring eligibility and active-generation locks (Postgres clock_timestamp()).
  loadChallenge(storeId: string, key: { id: string } | { secretHash: string }): Promise<Challenge | null>;
  observeChallenge(challenge: Challenge, candidate: TelegramEndpoint, updateId: number): Promise<boolean>;
  // Consume the challenge and replace the route binding together, resetting
  // test evidence and incrementing any existing binding version.
  consumeChallenge(challenge: Challenge, binding: NewBinding, now: Date): Promise<boolean>;
  writeBinding(binding: NewBinding): Promise<void>;
  loadBinding(storeId: string, route: RecipientRoute): Promise<RecipientBinding | null>;
  // CAS by binding ID, version and activation stamp. Reject a revoked or
  // superseded binding. Test timestamp updates preserve the authorization version.
  markTested(binding: RecipientBinding, testedAt: Date): Promise<boolean>;
  // Cancel pending challenges for this route, even when there is no binding.
  revokeRoute(storeId: string, route: RecipientRoute, now: Date): Promise<void>;
  // A change increments the preference version, invalidating grants and challenges.
  setPreference(input: OwnerInput & { enabled: boolean; now: Date }): Promise<void>;
};

export type RecipientPairingPort = {
  transaction<T>(callback: (tx: PairingTransaction) => Promise<T>): Promise<T>;
};

async function pairingContext(tx: PairingTransaction, owner: OwnerInput, route: RecipientRoute) {
  if (!(await tx.loadFeatureEnabled(owner.storeId)) || !(await tx.ownerIsActive(owner))) return null;
  const preference = await tx.loadPreference(owner.storeId);
  if (!preference?.enabled || preference.storeId !== owner.storeId ||
    preference.ownerUserId !== owner.ownerUserId) return null;
  const bot = await tx.loadActiveBot(owner.storeId, route);
  return bot?.storeId === owner.storeId && bot.route === route ? { preference, bot } : null;
}

function ownerEndpoint(evidence: ExistingOwnerEvidence | null, owner: OwnerInput, bot: BotActivation) {
  if (!evidence || evidence.revoked || evidence.storeId !== owner.storeId || evidence.ownerUserId !== owner.ownerUserId ||
    evidence.botId !== bot.botId || evidence.providerBotId !== bot.providerBotId ||
    evidence.privateChatActivationStamp !== bot.activationStamp || evidence.telegramChatId !== evidence.telegramUserId ||
    !/^[1-9]\d{0,19}$/.test(evidence.telegramUserId)) return null;
  return { telegramUserId: evidence.telegramUserId, telegramChatId: evidence.telegramChatId };
}

export async function setTelegramRecipientPreference(
  port: RecipientPairingPort,
  input: OwnerInput & { enabled: boolean },
  now = new Date(),
): Promise<boolean> {
  return port.transaction(async (tx) => {
    if (!(await tx.ownerIsActive(input)) || (input.enabled && !(await tx.loadFeatureEnabled(input.storeId)))) return false;
    await tx.setPreference({ ...input, now });
    return true;
  });
}

export async function revokeTelegramRecipient(
  port: RecipientPairingPort,
  input: OwnerInput & { route: RecipientRoute },
  now = new Date(),
): Promise<boolean> {
  return port.transaction(async (tx) => {
    if (!(await tx.ownerIsActive(input))) return false;
    await tx.revokeRoute(input.storeId, input.route, now);
    return true;
  });
}

export async function registerExistingOwnerProof(
  port: RecipientPairingPort,
  input: OwnerInput & { route: RecipientRoute; consent: RecipientConsent },
  now = new Date(),
): Promise<boolean> {
  return port.transaction(async (tx) => {
    const context = await pairingContext(tx, input, input.route);
    if (!context) return false;
    const { bot, preference } = context;
    const endpoint = ownerEndpoint(await tx.loadOwnerEvidence(bot, input.ownerUserId), input, bot);
    if (!endpoint) return false;
    await tx.writeBinding({
      ...bot, ...endpoint, ...input.consent, ownerUserId: input.ownerUserId,
      preferenceVersion: preference.version, confirmedAt: now,
    });
    return true;
  });
}

export async function issueStoreBotPairing(
  port: RecipientPairingPort,
  input: OwnerInput,
  now = new Date(),
): Promise<{ id: string; url: string; expiresAt: Date } | null> {
  return port.transaction(async (tx) => {
    const context = await pairingContext(tx, input, "store_bot");
    if (!context || !/^[A-Za-z0-9_]{5,32}$/.test(context.bot.username)) return null;
    const { bot, preference } = context;
    const evidence = await tx.loadOwnerEvidence(bot, input.ownerUserId);
    const expected = ownerEndpoint(evidence, input, bot);
    const payload = START_PREFIX + generateChannelSecret();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
    const { id } = await tx.insertChallenge({
      ...bot, ownerUserId: input.ownerUserId, preferenceVersion: preference.version, expiresAt,
      secretHash: hashChannelSecret(payload), expectedTelegramUserId: expected?.telegramUserId ?? null,
    });
    return { id, url: `https://t.me/${bot.username}?start=${payload}`, expiresAt };
  });
}

export async function observeStoreBotPairing(
  port: RecipientPairingPort,
  webhook: BotActivation,
  update: TelegramUpdate,
  now = new Date(),
): Promise<"unmatched" | "denied" | "observed"> {
  const message = update.message;
  const match = message?.text?.trim().match(START_PATTERN);
  if (!match) return "unmatched";
  const candidate = message && privateEndpoint(message);
  if (webhook.route !== "store_bot" || !candidate) return "denied";
  return port.transaction(async (tx) => {
    const challenge = await tx.loadChallenge(webhook.storeId, { secretHash: hashChannelSecret(match[1]) });
    if (!challenge || !sameActivation(webhook, challenge) ||
      challenge.state !== "awaiting_telegram" || !(challenge.expiresAt > now) ||
      (challenge.expectedTelegramUserId && challenge.expectedTelegramUserId !== candidate.telegramUserId)) return "denied";
    const context = await pairingContext(tx, challenge, "store_bot");
    if (!context || !sameActivation(context.bot, webhook) ||
      context.preference.version !== challenge.preferenceVersion) return "denied";
    return await tx.observeChallenge(challenge, candidate, update.updateId) ? "observed" : "denied";
  });
}

export async function getStoreBotPairingStatus(
  port: RecipientPairingPort,
  input: OwnerInput & { id: string },
  now = new Date(),
): Promise<{ status: "awaiting_telegram" } | {
  status: "awaiting_confirmation";
  observedVersion: number;
  telegramUserIdSuffix: string;
} | null> {
  return port.transaction(async (tx) => {
    const context = await pairingContext(tx, input, "store_bot");
    if (!context) return null;
    const challenge = await tx.loadChallenge(input.storeId, { id: input.id });
    if (!challenge || challenge.ownerUserId !== input.ownerUserId ||
      !sameActivation(challenge, context.bot) || challenge.preferenceVersion !== context.preference.version ||
      !(challenge.expiresAt > now)) return null;
    if (challenge.state === "awaiting_telegram") return { status: "awaiting_telegram" };
    return challenge.state === "awaiting_confirmation" && challenge.candidate ? {
      status: "awaiting_confirmation",
      observedVersion: challenge.version,
      telegramUserIdSuffix: challenge.candidate.telegramUserId.slice(-4),
    } : null;
  });
}

export async function confirmStoreBotPairing(
  port: RecipientPairingPort,
  input: OwnerInput & { id: string; observedVersion: number; consent: RecipientConsent },
  now = new Date(),
): Promise<boolean> {
  return port.transaction(async (tx) => {
    const context = await pairingContext(tx, input, "store_bot");
    if (!context) return false;
    const { bot, preference } = context;
    const challenge = await tx.loadChallenge(input.storeId, { id: input.id });
    if (!challenge || challenge.ownerUserId !== input.ownerUserId ||
      !sameActivation(challenge, bot) || challenge.preferenceVersion !== preference.version ||
      challenge.version !== input.observedVersion || challenge.state !== "awaiting_confirmation" ||
      !(challenge.expiresAt > now) || !challenge.candidate ||
      challenge.candidate.telegramChatId !== challenge.candidate.telegramUserId) return false;
    return tx.consumeChallenge(challenge, {
      ...bot, ...challenge.candidate, ...input.consent, ownerUserId: input.ownerUserId,
      preferenceVersion: preference.version, confirmedAt: now,
    }, now);
  });
}

export async function testRecipientBinding(
  port: RecipientPairingPort,
  input: OwnerInput & { route: RecipientRoute },
  sendTest: (bot: BotActivation, endpoint: TelegramEndpoint) => Promise<TelegramDeliveryResult>,
  clock = () => new Date(),
): Promise<TelegramDeliveryResult | { status: "fenced" } | { status: "sent_binding_changed" }> {
  const binding = await port.transaction(async (tx) => {
    const context = await pairingContext(tx, input, input.route);
    if (!context) return null;
    const binding = await tx.loadBinding(input.storeId, input.route);
    return binding && !binding.revokedAt && binding.ownerUserId === input.ownerUserId &&
      binding.preferenceVersion === context.preference.version && sameActivation(binding, context.bot) &&
      binding.telegramChatId === binding.telegramUserId && /^[1-9]\d{0,19}$/.test(binding.telegramUserId) &&
      (binding.receiveOptIn || binding.replyOptIn) ? binding : null;
  });
  if (!binding) return { status: "fenced" };

  const result = await sendTest(binding, {
    telegramUserId: binding.telegramUserId, telegramChatId: binding.telegramChatId,
  });
  if (result.status !== "sent") return result;
  const stored = await port.transaction(async (tx) => {
    const context = await pairingContext(tx, input, input.route);
    return context !== null && sameActivation(binding, context.bot) &&
      context.preference.version === binding.preferenceVersion && tx.markTested(binding, clock());
  });
  return stored ? result : { status: "sent_binding_changed" };
}
