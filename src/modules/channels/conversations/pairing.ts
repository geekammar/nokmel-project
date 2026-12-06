import { randomBytes } from "node:crypto";
import { generateChannelSecret, hashChannelSecret, verifyChannelSecret } from "../secret-box";
import type { TelegramDeliveryResult } from "../telegram-provider";
import type { TelegramUpdate } from "../telegram-update";
import {
  privateEndpoint, sameActivation,
  type BotActivation, type RecipientBinding, type RecipientPreference,
  type RecipientRoute, type TelegramEndpoint,
} from "./recipients";

const START_PREFIX = "conv_";
const START_PATTERN = /^\/start(?:@[A-Za-z0-9_]+)?\s+(conv_[A-Za-z0-9_-]{43})$/;
const CHALLENGE_TTL_MS = 10 * 60 * 1000;

export function isRecipientPairingStart(text: string) {
  return START_PATTERN.test(text.trim());
}

type ActivePairingBot = BotActivation & { username: string };
type OwnerInput = { storeId: string; ownerUserId: string };

type ConsentInput = OwnerInput & { route: RecipientRoute; consent: true; enableStoreBotFallback?: boolean };
type NewChallenge = BotActivation & OwnerInput & {
  secretHash: string;
  expectedTelegramUserId: string | null;
  expiresAt: Date;
};

type Challenge = NewChallenge & {
  id: string;
  state: "awaiting_telegram" | "awaiting_confirmation" | "consumed" | "cancelled";
  candidate: TelegramEndpoint | null;
  confirmationHash: string | null;
  confirmedAt: Date | null;
};

type NewBinding = Omit<RecipientBinding, "id" | "revokedAt">;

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
  testedAt?: Date | null;
};

export type PairingTransaction = {
  // Serialize recipient writes per store. Recheck eligibility, membership,
  // activation, policy and challenge state before the corresponding mutation.
  ownerIsActive(input: OwnerInput): Promise<boolean>;
  loadActiveBot(storeId: string, route: RecipientRoute): Promise<ActivePairingBot | null>;
  loadFeatureEnabled(storeId: string): Promise<boolean>;
  loadPreference(storeId: string): Promise<RecipientPreference | null>;
  loadOwnerEvidence(bot: BotActivation, ownerUserId: string): Promise<ExistingOwnerEvidence | null>;
  // Issuance cancels other pending challenges for the same store/route.
  insertChallenge(challenge: NewChallenge): Promise<{ id: string }>;
  // Observe and consume check challenge ID, state, revocation and expiry
  // using a locked row and database wall clock after
  // acquiring eligibility and active-generation locks (Postgres clock_timestamp()).
  loadChallenge(storeId: string, key: { id: string } | { secretHash: string }): Promise<Challenge | null>;
  observeChallenge(challenge: Challenge, candidate: TelegramEndpoint, confirmationHash: string, now: Date): Promise<boolean>;
  // Set confirmedAt and testedAt together. The trusted private chat was able to
  // receive its separate confirmation secret; no conversation consent yet.
  consumeChallenge(challenge: Challenge, now: Date): Promise<boolean>;
  // Revoke any previous binding for this purpose and issue a fresh binding ID.
  writeBinding(binding: NewBinding): Promise<void>;
  loadBinding(storeId: string, route: RecipientRoute): Promise<RecipientBinding | null>;
  // CAS by binding ID and activation stamp. Reject a revoked or superseded binding.
  markTested(binding: RecipientBinding, testedAt: Date): Promise<boolean>;
  // Cancel pending challenges for this route, even when there is no binding.
  revokeRoute(storeId: string, route: RecipientRoute, now: Date): Promise<void>;
  // Disablement revokes pending challenges in the same transaction.
  setPreference(input: OwnerInput & { enabled: boolean; storeBotFallbackEnabled: boolean; now: Date }): Promise<void>;
};

export type RecipientPairingPort = {
  transaction<T>(callback: (tx: PairingTransaction) => Promise<T>): Promise<T>;
};

type PairingRead = Pick<PairingTransaction, "ownerIsActive" | "loadActiveBot" | "loadFeatureEnabled"
  | "loadPreference" | "loadOwnerEvidence" | "loadBinding">;
type PairingObservation = PairingRead & Pick<PairingTransaction, "loadChallenge" | "observeChallenge">;

async function pairingContext(tx: PairingRead, owner: OwnerInput, route: RecipientRoute) {
  if (!(await tx.loadFeatureEnabled(owner.storeId)) || !(await tx.ownerIsActive(owner))) return null;
  const preference = await tx.loadPreference(owner.storeId);
  if (preference && (!preference.enabled || preference.storeId !== owner.storeId)) return null;
  const bot = await tx.loadActiveBot(owner.storeId, route);
  return bot?.storeId === owner.storeId && bot.route === route ? bot : null;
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
  input: OwnerInput & { enabled: boolean; storeBotFallbackEnabled: boolean },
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
  input: ConsentInput,
  now = new Date(),
): Promise<boolean> {
  return port.transaction(async (tx) => {
    const bot = await pairingContext(tx, input, input.route);
    if (!bot || input.consent !== true) return false;
    const evidence = await tx.loadOwnerEvidence(bot, input.ownerUserId);
    const endpoint = ownerEndpoint(evidence, input, bot);
    if (!endpoint) return false;
    const known = await knownAccount(tx, input, bot);
    if (known && known !== endpoint.telegramUserId) return false;
    await tx.writeBinding({
      ...bot, ...endpoint, ownerUserId: input.ownerUserId,
      verifiedAt: bot.activatedAt, consentedAt: now, testedAt: evidence?.testedAt ?? null,
    });
    if (input.route === "store_bot" && input.enableStoreBotFallback) {
      await tx.setPreference({ ...input, enabled: true, storeBotFallbackEnabled: true, now });
    }
    return true;
  });
}

async function knownAccount(tx: PairingRead, input: OwnerInput, bot: BotActivation) {
  const otherRoute = bot.route === "store_bot" ? "notification_bot" : "store_bot";
  const otherBot = await tx.loadActiveBot(bot.storeId, otherRoute);
  if (otherBot?.storeId !== bot.storeId || otherBot.route !== otherRoute) return null;
  const binding = await tx.loadBinding(bot.storeId, otherRoute);
  if (binding && !binding.revokedAt && binding.ownerUserId === input.ownerUserId &&
    sameActivation(binding, otherBot) && binding.telegramUserId === binding.telegramChatId) {
    return binding.telegramUserId;
  }
  return ownerEndpoint(await tx.loadOwnerEvidence(otherBot, input.ownerUserId), input, otherBot)?.telegramUserId ?? null;
}

export async function issueRecipientPairing(
  port: RecipientPairingPort,
  input: OwnerInput & { route: RecipientRoute },
  now = new Date(),
): Promise<{ id: string; url: string; expiresAt: Date } | null> {
  return port.transaction(async (tx) => {
    const bot = await pairingContext(tx, input, input.route);
    if (!bot || !/^[A-Za-z0-9_]{5,32}$/.test(bot.username)) return null;
    const current = await tx.loadBinding(input.storeId, input.route);
    if (current && !current.revokedAt && sameActivation(current, bot)) return null;
    const evidence = await tx.loadOwnerEvidence(bot, input.ownerUserId);
    const expected = ownerEndpoint(evidence, input, bot);
    const payload = START_PREFIX + generateChannelSecret();
    const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
    const { id } = await tx.insertChallenge({
      ...bot, ownerUserId: input.ownerUserId, expiresAt,
      secretHash: hashChannelSecret(payload), expectedTelegramUserId: expected?.telegramUserId ?? await knownAccount(tx, input, bot),
    });
    return { id, url: `https://t.me/${bot.username}?start=${payload}`, expiresAt };
  });
}

export async function observeRecipientPairing(
  port: { transaction<T>(callback: (tx: PairingObservation) => Promise<T>): Promise<T> },
  webhook: BotActivation,
  update: TelegramUpdate,
  now = new Date(),
): Promise<"unmatched" | "denied" | { status: "observed"; confirmationCode: string }> {
  const message = update.message;
  const match = message?.text?.trim().match(START_PATTERN);
  if (!match) return "unmatched";
  const candidate = message && privateEndpoint(message);
  if (!candidate) return "denied";
  return port.transaction(async (tx) => {
    const challenge = await tx.loadChallenge(webhook.storeId, { secretHash: hashChannelSecret(match[1]) });
    if (!challenge || !sameActivation(webhook, challenge) ||
      challenge.state !== "awaiting_telegram" || !(challenge.expiresAt > now) ||
      (challenge.expectedTelegramUserId && challenge.expectedTelegramUserId !== candidate.telegramUserId)) return "denied";
    const bot = await pairingContext(tx, challenge, webhook.route);
    if (!bot || !sameActivation(bot, webhook)) return "denied";
    const known = await knownAccount(tx, challenge, bot);
    if (known && known !== candidate.telegramUserId) return "denied";
    const confirmationCode = randomBytes(16).toString("base64url");
    return await tx.observeChallenge(challenge, candidate, hashChannelSecret(confirmationCode), now)
      ? { status: "observed", confirmationCode } : "denied";
  });
}

export async function getRecipientPairingStatus(
  port: RecipientPairingPort,
  input: OwnerInput & { id: string; route: RecipientRoute },
  now = new Date(),
): Promise<{ status: "awaiting_telegram" } | {
  status: "awaiting_confirmation";
  telegramUserIdSuffix: string;
} | null> {
  return port.transaction(async (tx) => {
    const bot = await pairingContext(tx, input, input.route);
    if (!bot) return null;
    const challenge = await tx.loadChallenge(input.storeId, { id: input.id });
    if (!challenge || challenge.ownerUserId !== input.ownerUserId ||
      !sameActivation(challenge, bot) ||
      !(challenge.expiresAt > now)) return null;
    if (challenge.state === "awaiting_telegram") return { status: "awaiting_telegram" };
    return challenge.state === "awaiting_confirmation" && challenge.candidate ? {
      status: "awaiting_confirmation",
      telegramUserIdSuffix: challenge.candidate.telegramUserId.slice(-4),
    } : null;
  });
}

export async function confirmRecipientPairing(
  port: RecipientPairingPort,
  input: OwnerInput & { id: string; route: RecipientRoute; confirmationCode: string },
  now = new Date(),
): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{22}$/.test(input.confirmationCode)) return false;
  return port.transaction(async (tx) => {
    const bot = await pairingContext(tx, input, input.route);
    if (!bot) return false;
    const challenge = await tx.loadChallenge(input.storeId, { id: input.id });
    if (!challenge || challenge.ownerUserId !== input.ownerUserId ||
      !sameActivation(challenge, bot) || challenge.state !== "awaiting_confirmation" ||
      !(challenge.expiresAt > now) || !challenge.candidate ||
      !challenge.confirmationHash || !verifyChannelSecret(input.confirmationCode, challenge.confirmationHash) ||
      (challenge.expectedTelegramUserId && challenge.expectedTelegramUserId !== challenge.candidate.telegramUserId) ||
      challenge.candidate.telegramChatId !== challenge.candidate.telegramUserId) return false;
    const known = await knownAccount(tx, challenge, bot);
    if (known && known !== challenge.candidate.telegramUserId) return false;
    return tx.consumeChallenge(challenge, now);
  });
}

export async function consentToPairedRecipient(
  port: RecipientPairingPort,
  input: ConsentInput & { id: string },
  now = new Date(),
): Promise<boolean> {
  return port.transaction(async (tx) => {
    const bot = await pairingContext(tx, input, input.route);
    if (!bot || input.consent !== true) return false;
    const proof = await tx.loadChallenge(input.storeId, { id: input.id });
    if (!proof || proof.ownerUserId !== input.ownerUserId || !sameActivation(proof, bot) ||
      proof.state !== "consumed" || !proof.candidate || !proof.confirmedAt ||
      proof.candidate.telegramChatId !== proof.candidate.telegramUserId) return false;
    const known = await knownAccount(tx, proof, bot);
    if (known && known !== proof.candidate.telegramUserId) return false;
    const current = await tx.loadBinding(input.storeId, input.route);
    if (current && !current.revokedAt && sameActivation(current, bot) &&
      (current.ownerUserId !== input.ownerUserId || current.telegramUserId !== proof.candidate.telegramUserId)) return false;
    await tx.writeBinding({
      ...bot, ...proof.candidate, ownerUserId: input.ownerUserId,
      verifiedAt: proof.confirmedAt, testedAt: proof.confirmedAt, consentedAt: now,
    });
    if (input.route === "store_bot" && input.enableStoreBotFallback) {
      await tx.setPreference({ ...input, enabled: true, storeBotFallbackEnabled: true, now });
    }
    return true;
  });
}

export async function testRecipientBinding(
  port: RecipientPairingPort,
  input: OwnerInput & { route: RecipientRoute },
  sendTest: (binding: RecipientBinding, endpoint: TelegramEndpoint) => Promise<TelegramDeliveryResult>,
  clock = () => new Date(),
): Promise<TelegramDeliveryResult | { status: "fenced" } | { status: "sent_binding_changed" }> {
  const binding = await port.transaction(async (tx) => {
    const bot = await pairingContext(tx, input, input.route);
    if (!bot) return null;
    const binding = await tx.loadBinding(input.storeId, input.route);
    return binding && !binding.revokedAt && binding.ownerUserId === input.ownerUserId &&
      sameActivation(binding, bot) &&
      binding.telegramChatId === binding.telegramUserId && /^[1-9]\d{0,19}$/.test(binding.telegramUserId) ? binding : null;
  });
  if (!binding) return { status: "fenced" };

  const result = await sendTest(binding, {
    telegramUserId: binding.telegramUserId, telegramChatId: binding.telegramChatId,
  });
  if (result.status !== "sent") return result;
  const stored = await port.transaction(async (tx) => {
    const bot = await pairingContext(tx, input, input.route);
    return bot !== null && sameActivation(binding, bot) && tx.markTested(binding, clock());
  });
  return stored ? result : { status: "sent_binding_changed" };
}
