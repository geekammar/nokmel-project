import { hasStageManagedPolicy } from "@/shared/staging-managed";
import { permitsStagingChildIngress } from "./staging-managed-proof";
import { and, desc, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import {
  managedBotAttempts,
  stores,
  notificationBotAttempts,
  notificationBotUpdates,
  notificationBots,
} from "@/db/schema";
import { AppError, assertUuid } from "../identity";
import { verifyChannelSecret, hashChannelSecret, decryptChannelSecret } from "./secret-box";
import { activeEnrolledManagedOwner } from "./managed-bot-binding";
import { createTelegramProvider } from "./telegram-api";
import type { TelegramProvider } from "./telegram-provider";
import { interceptConversationUpdate } from "./conversations/relay-ingress";
import type { ScheduleConversationDelivery } from "./conversations/relay-worker";
import { interceptConversationPairing } from "./conversations/relay-pairing-observer";
import { activeNotificationBot } from "./conversations/existing-owner-proof";
import { interceptMerchantAssistantInteraction } from "./merchant-assistant-interaction";
import {
  parseStartCommand,
  parseTelegramUpdate,
  type TelegramSender,
} from "./telegram-update";
import {
  assertAppOrigin,
  assertTelegramDisplayName,
  assertTelegramProviderUserId,
  assertTelegramUsername,
  assertWebhookSecretHeader,
  WEBHOOK_BODY_MAX_BYTES,
} from "./validation";

export type NotificationWebhookOutcome =
  | "processed"
  | "ignored"
  | "duplicate";

function candidateOf(sender: TelegramSender): {
  telegramUserId: string;
  username: string | null;
  displayName: string | null;
} | null {
  try {
    return {
      telegramUserId: assertTelegramProviderUserId(sender.id, "from"),
      username: assertTelegramUsername(sender.username),
      displayName: assertTelegramDisplayName(sender.displayName),
    };
  } catch {
    return null;
  }
}

export async function handleNotificationBotWebhook(
  db: Database,
  input: {
    botId: unknown;
    secretHeader: string | undefined;
    rawBody: string | Buffer;
    provider?: TelegramProvider;
    scheduleConversationDelivery?: ScheduleConversationDelivery;
    now?: Date;
  },
): Promise<NotificationWebhookOutcome> {
  const botId = assertUuid(input.botId, "botId");
  const now = input.now ?? new Date();
  const rawLength =
    typeof input.rawBody === "string"
      ? Buffer.byteLength(input.rawBody, "utf8")
      : input.rawBody.byteLength;
  if (rawLength > WEBHOOK_BODY_MAX_BYTES) throw new AppError("webhook_invalid", 400);

  const [bot] = await db
    .select()
    .from(notificationBots)
    .where(
      and(
        eq(notificationBots.id, botId),
        eq(notificationBots.provider, "telegram"),
      ),
    )
    .limit(1);
  if (!bot) throw new AppError("not_found", 404);

  const secretHeader = assertWebhookSecretHeader(input.secretHeader);
  if (!verifyChannelSecret(secretHeader, bot.webhookSecretHash)) {
    throw new AppError("webhook_unauthorized", 401);
  }

  const update = parseTelegramUpdate(input.rawBody);
  const sender = update.message?.from ?? update.callbackQuery?.from;
  const chat = update.message?.chat ?? update.callbackQuery?.chat;
  if (hasStageManagedPolicy() && (!sender || sender.isBot || chat?.type !== "private" || sender.id !== chat.id)) return "ignored";
  if (!(await permitsStagingChildIngress(db, { purpose: "merchant", botId: bot.providerBotId, botUsername: bot.botUsername,
      rowId: bot.id, storeId: bot.storeId, webhookUrl: bot.webhookUrl, linking: bot.status === "linking",
      userId: sender?.id ?? "" }))) return "ignored";
  const provider = input.provider ?? createTelegramProvider();
  // Managed assistants are private even if Telegram access settings are later changed.
  // Legacy manually connected notification bots keep their existing pairing policy.
  const managed = bot.providerBotId ? (await db.select().from(managedBotAttempts).where(and(
    eq(managedBotAttempts.storeId, bot.storeId),
    eq(managedBotAttempts.purpose, "merchant"),
    eq(managedBotAttempts.childBotId, bot.providerBotId),
  )).limit(1))[0] : null;
  if (managed) {
    const sender = update.message ?? update.callbackQuery;
    if (!sender || sender.from.isBot || sender.chat.type !== "private" ||
      sender.from.id !== managed.telegramUserId || sender.chat.id !== managed.telegramUserId ||
      managed.revokedAt || !(await activeEnrolledManagedOwner(db, managed.storeId, managed.ownerId))) return "ignored";
  }
  const conversation = await interceptConversationUpdate(db, {
    bot: { route: "notification_bot", row: bot }, update, provider,
    scheduleConversationDelivery: input.scheduleConversationDelivery,
  });
  if (conversation === "processed" || conversation === "duplicate") return conversation;
  const activation = activeNotificationBot(bot);
  if (await interceptConversationPairing(db, activation, update, provider)) return "processed";
  if (update.callbackQuery) return "ignored";
  const message = update.message;
  if (!message || message.from.isBot || message.chat.type !== "private") {
    return "ignored";
  }
  if (message.chat.id !== message.from.id) return "ignored";
  const candidate = candidateOf(message.from);
  if (!candidate) return "ignored";
  const interaction = await interceptMerchantAssistantInteraction(db, {
    bot: activation, update, provider, now,
  });
  if (interaction === "processed" || interaction === "duplicate") return interaction;
  const start = message.text ? parseStartCommand(message.text) : null;

  const outcome = await db.transaction(async (tx): Promise<NotificationWebhookOutcome> => {
    const [claimed] = await tx
      .insert(notificationBotUpdates)
      .values({
        botId: bot.id,
        updateId: update.updateId,
        storeId: bot.storeId,
        receivedAt: now,
      })
      .onConflictDoNothing()
      .returning({ updateId: notificationBotUpdates.updateId });
    if (!claimed) return "duplicate";

    const [lockedBot] = await tx
      .select()
      .from(notificationBots)
      .where(eq(notificationBots.id, bot.id))
      .for("update")
      .limit(1);
    if (!lockedBot || lockedBot.status !== "linking") return "ignored";
    const managedBareStart = Boolean(managed && message.text && /^\/start(?:@[A-Za-z0-9_]+)?\s*$/.test(message.text.trim()));
    if (!start || (!start.token && !managedBareStart)) return "ignored";

    const [attempt] = await tx
      .select()
      .from(notificationBotAttempts)
      .where(
        and(
          eq(notificationBotAttempts.botId, lockedBot.id),
          start.token ? eq(notificationBotAttempts.secretHash, hashChannelSecret(start.token)) : and(
            eq(notificationBotAttempts.managedProvisioningId, managed!.id),
            eq(notificationBotAttempts.expectedTelegramUserId, candidate.telegramUserId),
          ),
        ),
      )
      .orderBy(desc(notificationBotAttempts.createdAt), desc(notificationBotAttempts.id))
      .for("update")
      .limit(1);
    if (!attempt) return "ignored";
    if (attempt.expectedTelegramUserId && attempt.expectedTelegramUserId !== candidate.telegramUserId) {
      return "ignored";
    }

    if (attempt.state === "confirmed" || attempt.state === "superseded") {
      return "ignored";
    }
    if (attempt.state === "ambiguous") return "ignored";
    if (
      attempt.state === "expired" ||
      attempt.expiresAt.getTime() <= now.getTime()
    ) {
      if (attempt.state !== "expired") {
        await tx
          .update(notificationBotAttempts)
          .set({ state: "expired", secretCiphertext: null, updatedAt: now })
          .where(eq(notificationBotAttempts.id, attempt.id));
      }
      return "ignored";
    }

    if (attempt.state === "candidate_recorded") {
      if (attempt.candidateTelegramUserId === candidate.telegramUserId) {
        return "ignored";
      }
      await tx
        .update(notificationBotAttempts)
        .set({ state: "ambiguous", updatedAt: now })
        .where(eq(notificationBotAttempts.id, attempt.id));
      return "ignored";
    }

    if (attempt.state !== "awaiting_telegram") return "ignored";

    await tx
      .update(notificationBotAttempts)
      .set({
        state: "candidate_recorded",
        candidateTelegramUserId: candidate.telegramUserId,
        candidateChatId: message.chat.id,
        candidateUsername: candidate.username,
        candidateDisplayName: candidate.displayName,
        candidateRecordedAt: now,
        updatedAt: now,
      })
      .where(eq(notificationBotAttempts.id, attempt.id));
    return "processed";
  });
  if (outcome === "processed" && managed) {
    try {
      const [store] = await db.select({ locale: stores.defaultLocale }).from(stores).where(eq(stores.id, bot.storeId)).limit(1);
      if (store) {
        const ar = store.locale === "ar";
        await provider.sendMessage({
          token: decryptChannelSecret(bot.botTokenCiphertext), chatId: message.chat.id,
          text: ar ? "تم التحقق من حسابك. عد إلى نكمل لتأكيد ربط مساعدك." : "Your account is verified. Return to Nokmel to confirm the connection.",
          keyboard: [[{ text: ar ? "العودة إلى نكمل" : "Back to Nokmel", url: `${assertAppOrigin(process.env.APP_ORIGIN)}/${store.locale}/app/stores/${bot.storeId}/settings/telegram?return=merchant#notifications-title` }]],
        });
      }
    } catch { console.warn("Merchant assistant return link could not be sent."); }
  }
  return outcome;
}
