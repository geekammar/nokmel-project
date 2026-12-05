import type { TelegramDeliveryResult } from "../telegram-provider";
import type { TelegramChat, TelegramSender } from "../telegram-update";

export type RecipientRoute = "notification_bot" | "store_bot";

export type BotActivation = {
  storeId: string;
  route: RecipientRoute;
  botId: string;
  providerBotId: string;
  activationStamp: string;
  activatedAt: Date;
  generation: number | null;
};

export type TelegramEndpoint = {
  telegramUserId: string;
  telegramChatId: string;
};

export type RecipientConsent = {
  receiveOptIn: boolean;
  replyOptIn: boolean;
  fallbackOptIn: boolean;
};

export type RecipientBinding = BotActivation & TelegramEndpoint & RecipientConsent & {
  id: string;
  version: number;
  preferenceVersion: number;
  ownerUserId: string;
  confirmedAt: Date;
  testedAt: Date | null;
  revokedAt: Date | null;
};

export type RecipientPreference = { storeId: string; enabled: boolean; version: number; ownerUserId: string };

export type RecipientState = {
  storeId: string;
  storeUsable: boolean;
  featureEnabled: boolean;
  preference: RecipientPreference | null;
  endpoints: readonly {
    activeBot: BotActivation;
    binding: RecipientBinding | null;
    ownerActive: boolean;
  }[];
};

export type RecipientReader = {
  // Ingress mutations must use a reader bound to the same transaction as append.
  // Dispatch must refresh this read when fencing the start of each attempt.
  loadRecipientState(storeId: string): Promise<RecipientState | null>;
};

export type VerifiedDestination = BotActivation & TelegramEndpoint & {
  bindingId: string;
  bindingVersion: number;
  ownerUserId: string;
};

type EndpointStatus = "disabled" | "unavailable" | "unpaired" | "untested" | "revoked" | "ready";

export type RecipientEligibility = {
  primary: RecipientRoute | "dashboard";
  notificationBot: EndpointStatus;
  storeBot: EndpointStatus;
};

export function sameActivation(left: BotActivation, right: BotActivation): boolean {
  return left.storeId === right.storeId && left.route === right.route && left.botId === right.botId &&
    left.providerBotId === right.providerBotId && left.activationStamp === right.activationStamp &&
    left.generation === right.generation && left.activatedAt.getTime() === right.activatedAt.getTime();
}

export function privateEndpoint(input: { chat: TelegramChat; from: TelegramSender }): TelegramEndpoint | null {
  if (input.chat.type !== "private" || input.from.isBot || input.chat.id !== input.from.id ||
    !/^[1-9]\d{0,19}$/.test(input.from.id)) return null;
  return { telegramUserId: input.from.id, telegramChatId: input.chat.id };
}

function evaluateEndpoint(
  state: RecipientState | null,
  storeId: string,
  route: RecipientRoute,
  purpose: "receive" | "reply",
): { status: EndpointStatus; destination?: VerifiedDestination } {
  if (state?.storeId !== storeId || !state.storeUsable || !state.featureEnabled || !state.preference?.enabled ||
    state.preference.storeId !== storeId) return { status: "disabled" };
  const endpoint = state.endpoints.find(({ activeBot }) => activeBot.route === route);
  if (!endpoint || endpoint.activeBot.storeId !== storeId) return { status: "unavailable" };
  const { activeBot, binding, ownerActive } = endpoint;
  if (binding?.revokedAt) return { status: "revoked" };
  if (!binding || !ownerActive || state.preference.ownerUserId !== binding.ownerUserId ||
    state.preference.version !== binding.preferenceVersion || !sameActivation(activeBot, binding) ||
    binding.telegramChatId !== binding.telegramUserId || !/^[1-9]\d{0,19}$/.test(binding.telegramUserId) ||
    !(binding.confirmedAt >= activeBot.activatedAt)) return { status: "unpaired" };
  if (!(purpose === "reply" ? binding.replyOptIn : binding.receiveOptIn && (
    route === "notification_bot" || binding.fallbackOptIn
  ))) return { status: "disabled" };
  if (!binding.testedAt || !(binding.testedAt >= binding.confirmedAt)) return { status: "untested" };
  return {
    status: "ready",
    destination: {
      ...activeBot,
      telegramUserId: binding.telegramUserId,
      telegramChatId: binding.telegramChatId,
      ownerUserId: binding.ownerUserId,
      bindingId: binding.id,
      bindingVersion: binding.version,
    },
  };
}

export async function getRecipientEligibility(reader: RecipientReader, storeId: string): Promise<RecipientEligibility> {
  const state = await reader.loadRecipientState(storeId);
  const merchant = evaluateEndpoint(state, storeId, "notification_bot", "receive");
  const store = evaluateEndpoint(state, storeId, "store_bot", "receive");
  return {
    primary: merchant.destination?.route ?? store.destination?.route ?? "dashboard",
    notificationBot: merchant.status,
    storeBot: store.status,
  };
}

export async function resolveRecipient(reader: RecipientReader, storeId: string): Promise<VerifiedDestination | null> {
  const state = await reader.loadRecipientState(storeId);
  return evaluateEndpoint(state, storeId, "notification_bot", "receive").destination ??
    evaluateEndpoint(state, storeId, "store_bot", "receive").destination ?? null;
}

export async function revalidateRecipient(
  reader: RecipientReader,
  planned: VerifiedDestination,
): Promise<VerifiedDestination | null> {
  const state = await reader.loadRecipientState(planned.storeId);
  const current = evaluateEndpoint(state, planned.storeId, planned.route, "receive").destination;
  return current && sameActivation(current, planned) && current.bindingId === planned.bindingId &&
    current.bindingVersion === planned.bindingVersion && current.telegramChatId === planned.telegramChatId
    ? current : null;
}

export async function resolveRecipientFallback(
  reader: RecipientReader,
  primary: VerifiedDestination,
  result: TelegramDeliveryResult,
): Promise<VerifiedDestination | null> {
  if (primary.route !== "notification_bot" || result.status !== "permanent_failure" || !result.fallbackAllowed) {
    return null;
  }
  const state = await reader.loadRecipientState(primary.storeId);
  return evaluateEndpoint(state, primary.storeId, "store_bot", "receive").destination ?? null;
}

export type MerchantReplyReference = BotActivation & {
  role: "merchant";
  bindingId: string;
  bindingVersion: number;
  telegramChatId: string;
};

export async function authorizeMerchantReply(
  reader: RecipientReader,
  webhook: BotActivation,
  action: { chat: TelegramChat; from: TelegramSender },
  reference: MerchantReplyReference | null,
): Promise<{ actorUserId: string } | null> {
  // The reference must come from a server-side message/prompt mapping lookup.
  const endpoint = privateEndpoint(action);
  if (!endpoint || !reference || reference.role !== "merchant" || !sameActivation(webhook, reference)) return null;
  const state = await reader.loadRecipientState(webhook.storeId);
  const destination = evaluateEndpoint(state, webhook.storeId, webhook.route, "reply").destination;
  return destination && sameActivation(destination, webhook) && destination.bindingId === reference.bindingId &&
    destination.bindingVersion === reference.bindingVersion && endpoint.telegramChatId === reference.telegramChatId &&
    endpoint.telegramChatId === destination.telegramChatId && endpoint.telegramUserId === destination.telegramUserId
    ? { actorUserId: destination.ownerUserId } : null;
}
