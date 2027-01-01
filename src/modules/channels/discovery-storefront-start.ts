import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Transaction } from "@/db/types";
import {
  channelConnections, channelLinkAttempts, invitations, managedBotAttempts, stores, type ChannelConnection,
} from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { stagingChildBinding } from "./staging-managed-proof";
import { managedBotConfig } from "./managed-bot-config";
import { generateChannelSecret, hashChannelSecret } from "./secret-box";
import { LINK_ATTEMPT_TTL_MS } from "./validation";
import { parseStartCommand, type TelegramMessage } from "./telegram-update";

// Called after authenticated private ingress, store lock and new update claim.
// A buyer cannot publish a draft or establish an owner binding.
export async function discoveryStorefrontStart(
  tx: Transaction, original: ChannelConnection, message: TelegramMessage, now: Date,
) {
  const start = parseStartCommand(message.text ?? "");
  const actor = message.from.id;
  if (!start || message.chat.id !== actor || message.chat.type !== "private" || message.from.isBot) return null;
  const [store] = await tx.select({ status: stores.status }).from(stores).where(eq(stores.id, original.storeId));
  if (!store || store.status === "suspended" || (store.status === "active" && original.status === "active")) return null;
  const [bot] = await tx.select().from(channelConnections).where(and(
    eq(channelConnections.id, original.id), eq(channelConnections.storeId, original.storeId),
    eq(channelConnections.provider, "telegram"), eq(channelConnections.webhookSecretHash, original.webhookSecretHash),
  )).for("update");
  if (!bot?.providerVerifiedAt || !bot.providerBotId || !bot.botUsername || bot.providerBotId !== original.providerBotId ||
      bot.status === "suspended" || bot.webhookUrl !== original.webhookUrl) return null;
  const binding = await stagingChildBinding(tx, "storefront", bot.providerBotId, bot.storeId);
  if (!binding || binding.ownerId !== bot.linkedByUserId || binding.telegramUserId !== actor) return null;
  const [invite] = await tx.select({ id: invitations.id }).from(invitations).where(and(
    eq(invitations.storeId, bot.storeId), eq(invitations.role, "owner"), eq(invitations.acceptedBy, binding.ownerId),
    isNotNull(invitations.acceptedAt), isNull(invitations.revokedAt),
  )).limit(1);
  if (!invite) return null;
  const [link] = await tx.select().from(channelLinkAttempts).where(and(
    eq(channelLinkAttempts.storeId, bot.storeId), eq(channelLinkAttempts.connectionId, bot.id),
  )).orderBy(desc(channelLinkAttempts.createdAt), desc(channelLinkAttempts.id)).for("update").limit(1);
  if (!link?.managedProvisioningId || link.expectedTelegramUserId !== actor) return null;
  const [proof] = await tx.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(and(
    eq(managedBotAttempts.id, link.managedProvisioningId), eq(managedBotAttempts.storeId, bot.storeId),
    eq(managedBotAttempts.ownerId, binding.ownerId), eq(managedBotAttempts.telegramUserId, actor),
    eq(managedBotAttempts.purpose, "storefront"), eq(managedBotAttempts.childBotId, bot.providerBotId),
    eq(managedBotAttempts.managerBotId, managedBotConfig("storefront").botId),
    isNotNull(managedBotAttempts.provisionedAt), isNull(managedBotAttempts.revokedAt),
  )).for("update");
  if (!proof) return null;

  let active = bot;
  const sent = (message.sentAtSeconds ?? 0) * 1000;
  const fresh = sent >= now.getTime() - 120_000 && sent <= now.getTime() + 5_000 &&
    sent >= Math.floor(link.createdAt.getTime() / 1000) * 1000;
  const bare = message.text?.trim() === "/start";
  if (bot.status === "linking") {
    if (link.state !== "awaiting_telegram" && link.state !== "candidate_recorded" && link.state !== "expired") return null;
    const recorded = link.candidateTelegramUserId === actor && link.candidateChatId === actor && !!link.candidateRecordedAt;
    if (link.state === "candidate_recorded" && !recorded) return null;
    const confirmed = {
      state: "confirmed" as const, secretCiphertext: null, candidateTelegramUserId: actor,
      candidateChatId: actor, candidateUsername: message.from.username, candidateDisplayName: message.from.displayName,
      candidateRecordedAt: now, confirmedByUserId: binding.ownerId, confirmedAt: now, updatedAt: now,
    };
    if (link.expiresAt <= now || link.state === "expired") {
      // Never accept the expired secret. Require a separate fresh owner message
      // after a previously proved child challenge and keep the expired row.
      if (!bare || !fresh || !recorded || sent < link.expiresAt.getTime()) return null;
      await tx.update(channelLinkAttempts).set({ state: "expired", secretCiphertext: null, updatedAt: now })
        .where(eq(channelLinkAttempts.id, link.id));
      await tx.insert(channelLinkAttempts).values({
        ...confirmed, connectionId: bot.id, storeId: bot.storeId, managedProvisioningId: proof.id,
        expectedTelegramUserId: actor, secretHash: hashChannelSecret(generateChannelSecret()),
        createdAt: now, expiresAt: new Date(now.getTime() + LINK_ATTEMPT_TTL_MS),
      });
    } else {
      const validToken = start.token && link.secretCiphertext && hashChannelSecret(start.token) === link.secretHash;
      if (!validToken && !(bare && recorded && fresh)) return null;
      await tx.update(channelLinkAttempts).set(confirmed).where(eq(channelLinkAttempts.id, link.id));
    }
    [active] = await tx.update(channelConnections).set({
      status: "active", linkedTelegramUserId: actor, linkedTelegramChatId: actor,
      linkedTelegramUsername: message.from.username, activatedAt: now, updatedAt: now,
    }).where(eq(channelConnections.id, bot.id)).returning();
  } else if (!fresh || !bare || link.state !== "confirmed" || link.confirmedByUserId !== binding.ownerId ||
      bot.linkedTelegramUserId !== actor || bot.linkedTelegramChatId !== actor) return null;

  if (store.status === "draft") {
    await tx.update(stores).set({
      status: "active", // Preserve the existing intake flag, including any explicit stop.
      orderIntakeRevision: sql`${stores.orderIntakeRevision} + 1`, updatedAt: now,
    }).where(and(eq(stores.id, bot.storeId), eq(stores.status, "draft")));
    await appendAdministrativeAudit(tx, {
      action: "store.activate", actorUserId: binding.ownerId, targetId: bot.storeId,
      operationId: link.id, outcome: "succeeded", reason: "routine",
    });
  }
  return active;
}
