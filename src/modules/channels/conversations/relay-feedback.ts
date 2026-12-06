import { and, eq, sql } from "drizzle-orm";
import { conversationTelegramMessages as mappings } from "@/db/schema";
import type { Database } from "@/db/types";
import { getConversationMessage, type ConversationActor, type MessageView, type SenderRole } from "@/modules/conversations";
import { sendTelegramDelivery, type TelegramProvider } from "../telegram-provider";
import { removePromptMessages } from "./relay-prompts";
import { activationKey } from "./relay-storage";
import { continueShoppingKeyboard, relayCopy, type RelayLocale } from "./relay-copy";
import { deliverTelegramConversationMessage, type ScheduleConversationDelivery } from "./relay-worker";
import type { BotActivation } from "./recipients";

export const controlEndpoint = (endpointKey: string) => `${endpointKey}:control`;
export const followUpControlEndpoint = (endpointKey: string) => `${endpointKey}:follow-up`;

export async function confirmRelaySend(db: Database, input: {
  bot: BotActivation; chatId: string; token: string; provider: TelegramProvider; locale: RelayLocale;
  actor: ConversationActor; viewer: { role: SenderRole; bindingId: string | null };
  message: MessageView; first: boolean; schedule?: ScheduleConversationDelivery; feedbackId?: number;
}) {
  const { bot, chatId, token, provider, locale, actor, viewer, message } = input;
  const { storeId } = bot;
  const copy = relayCopy[locale];
  const offerRetry = (detail: MessageView) => detail.delivery.status === "failed" &&
    ["no_route", "blocked", "route_revoked", "rejected"].includes(detail.delivery.failure ?? "");
  async function run() {
    let current = message;
    if (message.delivery.status === "pending" && input.schedule) {
      await deliverTelegramConversationMessage(db, provider, storeId, message.id);
      current = await getConversationMessage(db, {
        storeId, actor, conversationId: message.conversationId, messageId: message.id,
      });
    }
    const { status } = current.delivery;
    const merchant = viewer.role === "merchant";
    const text = merchant
      ? status === "sent" ? copy.merchantSent : status === "failed" ? copy.merchantFailed : copy.merchantPending
      : status === "sent" ? input.first ? copy.firstSent : copy.followUpSent : copy.saved;
    const keyboard = merchant
      ? offerRetry(current) ? [[{ text: copy.retry, callbackData: "cv:t" }]] : undefined
      : [
        ...continueShoppingKeyboard(locale),
        ...(!input.first ? [[{ text: copy.historyButton, callbackData: "cv:h" }]] : []),
      ];
    if (input.feedbackId) {
      await provider.editMessageText({ token, chatId, messageId: input.feedbackId, text, keyboard: keyboard ?? [] });
      return;
    }
    const confirmation = await sendTelegramDelivery(provider, { token, chatId, text, keyboard });
    if (confirmation.status === "sent" && keyboard) {
      const endpointKey = !merchant && !input.first ? followUpControlEndpoint(activationKey(bot)) : controlEndpoint(activationKey(bot));
      await db.insert(mappings).values({
        storeId, endpointKey, chatId, telegramMessageId: String(confirmation.messageId),
        conversationId: message.conversationId, messageId: message.id,
        recipientBindingId: viewer.bindingId, viewerRole: viewer.role, direction: "delivered",
      });
      if (!merchant && !input.first) {
        // First confirmations remain usable. Supersede only older follow-up controls.
        const older = await db.delete(mappings).where(and(
          eq(mappings.storeId, storeId), eq(mappings.endpointKey, endpointKey), eq(mappings.chatId, chatId),
          eq(mappings.conversationId, message.conversationId), eq(mappings.viewerRole, "buyer"),
          sql`${mappings.telegramMessageId}::bigint < ${confirmation.messageId}`,
        )).returning({ telegramMessageId: mappings.telegramMessageId });
        // Older receipts are control messages only. The canonical text and its reply mappings stay intact.
        await removePromptMessages(provider, token, chatId, older);
      }
    }
  }

  if (input.schedule && message.delivery.status === "pending") {
    input.schedule(() => run().catch(() => { console.warn("Conversation feedback could not be completed."); }));
  } else {
    await run();
  }
}
