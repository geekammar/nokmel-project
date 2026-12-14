import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { channelBuyers, channelBuyerSessions, conversationTelegramPrompts as prompts } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { conversationLimits } from "@/modules/conversations";
import { AppError } from "@/modules/identity";
import { sendTelegramDelivery, type TelegramProvider, type TelegramSendMessage } from "../telegram-provider";
import { activationKey } from "./relay-storage";
import type { BotActivation } from "./recipients";

type PromptScope = { storeId: string; endpointKey: string; chatId: string; telegramUserId: string };
type NewPrompt = Pick<typeof prompts.$inferInsert, "actorRole" | "recipientBindingId" | "conversationId" | "parentId" | "context">;
export type RelayPrompt = typeof prompts.$inferSelect;
type Executor = Database | Transaction;

export function relayPromptScope(bot: BotActivation, chatId: string): PromptScope {
  return { storeId: bot.storeId, endpointKey: activationKey(bot), chatId, telegramUserId: chatId };
}

function owned(scope: PromptScope) {
  return and(eq(prompts.storeId, scope.storeId), eq(prompts.endpointKey, scope.endpointKey),
    eq(prompts.chatId, scope.chatId), eq(prompts.telegramUserId, scope.telegramUserId));
}

const open = and(isNull(prompts.consumedAt), isNull(prompts.cancelledAt));
const now = sql`clock_timestamp()`;

/** Locks the commerce checkpoint while a plain conversation input is being committed. */
export async function shoppingInput(executor: Executor, bot: BotActivation, chatId: string, lock = false) {
  if (bot.route !== "store_bot") return { revision: -1, busy: false };
  const query = executor.select({
    revision: channelBuyerSessions.navigationRevision, input: channelBuyerSessions.inputState,
    paymentStep: channelBuyerSessions.paymentStep,
  }).from(channelBuyerSessions).innerJoin(channelBuyers, and(
    eq(channelBuyers.storeId, channelBuyerSessions.storeId), eq(channelBuyers.id, channelBuyerSessions.buyerId),
  )).where(and(eq(channelBuyers.storeId, bot.storeId), eq(channelBuyers.connectionId, bot.botId),
    eq(channelBuyers.providerBotId, bot.providerBotId), eq(channelBuyers.providerUserId, chatId)));
  const [session] = lock ? await query.for("share", { of: channelBuyerSessions }) : await query;
  return { revision: session?.revision ?? -1, busy: Boolean(session && (session.input !== "none" || session.paymentStep)) };
}

function lockPromptChat(tx: Transaction, scope: PromptScope) {
  const key = JSON.stringify(["conversation-prompt", scope.storeId, scope.endpointKey, scope.chatId]);
  return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

export async function findPlainPrompt(db: Database, scope: PromptScope, messageId: number) {
  return db.transaction(async (tx) => {
    // Wait for an in-flight prompt send to commit its target before accepting text.
    await lockPromptChat(tx, scope);
    const [prompt] = await tx.select().from(prompts).where(and(
      owned(scope), open, isNotNull(prompts.inputRevision),
    )).orderBy(sql`${prompts.telegramMessageId}::bigint desc`).limit(1);
    return prompt && Number(prompt.telegramMessageId) < messageId ? prompt : undefined;
  });
}

export async function retirePrompts(
  tx: Transaction, scope: PromptScope, filter = sql`true`,
) {
  return tx.update(prompts).set({ cancelledAt: now }).where(and(owned(scope), open, filter))
    .returning({ telegramMessageId: prompts.telegramMessageId });
}

export async function removePromptMessages(
  provider: TelegramProvider, token: string, chatId: string, retired: { telegramMessageId: string }[],
) {
  await Promise.all(retired.map(({ telegramMessageId }) =>
    provider.deleteMessage({ token, chatId, messageId: Number(telegramMessageId) }).catch(() => undefined)));
}

export async function openRelayPrompt(db: Database, input: {
  bot: BotActivation; chatId: string; token: string; provider: TelegramProvider;
  prepare: (tx: Transaction) => Promise<{ target: NewPrompt; message: Pick<TelegramSendMessage, "text" | "keyboard" | "entities"> }>;
}) {
  const { bot, chatId, token, provider } = input;
  const scope = relayPromptScope(bot, chatId);
  const result = await db.transaction(async (tx) => {
    await lockPromptChat(tx, scope);
    const { target, message } = await input.prepare(tx);
    const { revision } = await shoppingInput(tx, bot, chatId);
    const opened = await sendTelegramDelivery(provider, { token, chatId, ...message });
    if (opened.status !== "sent") return null;
    const retired = await retirePrompts(tx, scope);
    await tx.insert(prompts).values({
      ...scope, ...target, telegramMessageId: String(opened.messageId), inputRevision: revision,
      expiresAt: sql`clock_timestamp() + ${conversationLimits.promptMinutes} * interval '1 minute'`,
    });
    return retired;
  });
  if (result) await removePromptMessages(provider, token, chatId, result);
  return result !== null;
}

export function cancelRelayPrompt(tx: Transaction, scope: PromptScope, messageId: string) {
  return retirePrompts(tx, scope, sql`${prompts.telegramMessageId} = ${messageId} and ${prompts.expiresAt} > ${now}`);
}

export async function consumeRelayPrompt(
  tx: Transaction, bot: BotActivation, prompt: RelayPrompt, explicit: boolean,
) {
  if (prompt.inputRevision !== null) {
    const state = await shoppingInput(tx, bot, prompt.chatId, true);
    // A shipping-inquiry prompt owns the checkout's zone step input; a pending
    // checkout state does not block the explicit address it asks for.
    const shippingPrompt = prompt.context?.kind === "shipping";
    if (state.revision !== prompt.inputRevision || (!explicit && state.busy && !shippingPrompt)) {
      throw new AppError("conflict", 409);
    }
  }
  const [consumed] = await tx.update(prompts).set({ consumedAt: now }).where(and(
    eq(prompts.storeId, prompt.storeId), eq(prompts.id, prompt.id), open, gt(prompts.expiresAt, now),
  )).returning({ id: prompts.id });
  if (!consumed) throw new AppError("conflict", 409);
}
