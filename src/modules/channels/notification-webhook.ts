import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import {
  notificationBotAttempts,
  notificationBotUpdates,
  notificationBots,
} from "@/db/schema";
import { AppError, assertUuid } from "../identity";
import { verifyChannelSecret, hashChannelSecret } from "./secret-box";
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
  const provider = input.provider ?? createTelegramProvider();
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

  return db.transaction(async (tx) => {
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
    if (!start || !start.token) return "ignored";

    const [attempt] = await tx
      .select()
      .from(notificationBotAttempts)
      .where(
        and(
          eq(notificationBotAttempts.botId, lockedBot.id),
          eq(notificationBotAttempts.secretHash, hashChannelSecret(start.token)),
        ),
      )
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
}
