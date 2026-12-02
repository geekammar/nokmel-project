import { and, eq } from "drizzle-orm";
import type { Transaction } from "@/db/types";
import {
  channelLinkAttempts,
  type ChannelConnection,
} from "@/db/schema";
import {
  assertTelegramDisplayName,
  assertTelegramProviderUserId,
  assertTelegramUsername,
} from "./validation";
import { hashChannelSecret } from "./secret-box";
import type { TelegramUpdate } from "./telegram-update";
import { parseStartCommand } from "./telegram-update";
import type { ChannelNotice } from "./notices";

export async function recordLinkCandidate(
  tx: Transaction,
  connection: ChannelConnection,
  update: TelegramUpdate,
  now: Date,
): Promise<{ notice: ChannelNotice; processed: boolean }> {
  const message = update.message;
  if (!message || message.chat.type !== "private" || message.from.isBot || !message.text) {
    return { notice: "none", processed: true };
  }
  if (message.chat.id !== message.from.id) return { notice: "none", processed: true };
  const start = parseStartCommand(message.text);
  if (!start || !start.token) return { notice: "none", processed: true };

  let telegramUserId: string;
  let username: string | null;
  let displayName: string | null;
  try {
    telegramUserId = assertTelegramProviderUserId(message.from.id, "from");
    username = assertTelegramUsername(message.from.username);
    displayName = assertTelegramDisplayName(message.from.displayName);
  } catch {
    return { notice: "none", processed: true };
  }

  const [attempt] = await tx
    .select()
    .from(channelLinkAttempts)
    .where(
      and(
        eq(channelLinkAttempts.connectionId, connection.id),
        eq(channelLinkAttempts.secretHash, hashChannelSecret(start.token)),
      ),
    )
    .for("update")
    .limit(1);
  if (!attempt) return { notice: "none", processed: true };
  if (attempt.expectedTelegramUserId && attempt.expectedTelegramUserId !== telegramUserId) {
    return { notice: "none", processed: true };
  }

  if (
    attempt.state === "confirmed" ||
    attempt.state === "superseded"
  ) {
    return { notice: "none", processed: true };
  }
  if (attempt.state === "ambiguous") {
    return { notice: "link_ambiguous", processed: false };
  }
  if (
    attempt.state === "expired" ||
    attempt.expiresAt.getTime() <= now.getTime()
  ) {
    if (attempt.state !== "expired") {
      await tx
        .update(channelLinkAttempts)
        .set({ state: "expired", secretCiphertext: null, updatedAt: now })
        .where(eq(channelLinkAttempts.id, attempt.id));
    }
    return { notice: "link_expired", processed: false };
  }

  if (attempt.state === "candidate_recorded") {
    if (attempt.candidateTelegramUserId === telegramUserId) {
      return { notice: "link_waiting", processed: false };
    }
    await tx
      .update(channelLinkAttempts)
      .set({ state: "ambiguous", updatedAt: now })
      .where(eq(channelLinkAttempts.id, attempt.id));
    return { notice: "link_ambiguous", processed: false };
  }

  if (attempt.state !== "awaiting_telegram") {
    return { notice: "none", processed: true };
  }

  await tx
    .update(channelLinkAttempts)
    .set({
      state: "candidate_recorded",
      candidateTelegramUserId: telegramUserId,
      candidateChatId: message.chat.id,
      candidateUsername: username,
      candidateDisplayName: displayName,
      candidateRecordedAt: now,
      updatedAt: now,
    })
    .where(eq(channelLinkAttempts.id, attempt.id));
  return { notice: "link_waiting", processed: false };
}
