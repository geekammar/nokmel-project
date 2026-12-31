import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { channelConnections, channelLinkAttempts, managedBotAttempts } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError, hasLockedActiveOwner, type Principal } from "../identity";
import { CANCELLED_MANAGED_PREFIX } from "./historical-managed-recovery";
import { activeEnrolledManagedOwner } from "./managed-bot-binding";
import { handleClaimOnRowRewriteOrDisconnect } from "./provider-bot-claim";
import { encryptChannelSecret, generateChannelSecret, hashChannelSecret } from "./secret-box";

export async function disconnectStorefrontBot(
  db: Database,
  actor: Principal,
  storeId: string,
  now = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    const [managedAttempt] = await tx.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(and(
      eq(managedBotAttempts.storeId, storeId), eq(managedBotAttempts.purpose, "storefront"), isNull(managedBotAttempts.revokedAt),
    )).limit(1);
    if (managedAttempt ? !(await activeEnrolledManagedOwner(tx, storeId, actor.userId)) : !(await hasLockedActiveOwner(tx, storeId, actor.userId))) {
      throw new AppError("forbidden", 403);
    }

    // Lock order: stores (activeEnrolledManagedOwner) -> managed_bot_attempts ->
    // channel_connections -> provider_bot_claims.
    await tx.update(managedBotAttempts)
      .set({ revokedAt: now, challengeCiphertext: null,
        managerStartUpdateId: sql`${CANCELLED_MANAGED_PREFIX} || coalesce(${managedBotAttempts.managerStartUpdateId}, '')` })
      .where(and(
        eq(managedBotAttempts.storeId, storeId),
        eq(managedBotAttempts.purpose, "storefront"),
        isNull(managedBotAttempts.revokedAt),
      ));

    const [existing] = await tx
      .select({ id: channelConnections.id, providerBotId: channelConnections.providerBotId })
      .from(channelConnections)
      .where(and(
        eq(channelConnections.storeId, storeId),
        eq(channelConnections.provider, "telegram"),
      ))
      .for("update")
      .limit(1);
    if (!existing) return;

    await handleClaimOnRowRewriteOrDisconnect(tx, {
      role: "storefront",
      storeId,
      rowId: existing.id,
      existingProviderBotId: existing.providerBotId,
      incomingBotId: null,
      reason: "disconnected",
      now,
    });

    const secret = generateChannelSecret();
    await tx.update(channelConnections).set({
      status: "suspended",
      botUsername: null,
      providerBotId: null,
      classicCommandsReady: false,
      botTokenCiphertext: encryptChannelSecret(generateChannelSecret()),
      webhookSecretHash: hashChannelSecret(secret),
      webhookSecretCiphertext: encryptChannelSecret(secret),
      linkedTelegramUserId: null,
      linkedTelegramChatId: null,
      linkedTelegramUsername: null,
      providerVerifiedAt: null,
      activatedAt: null,
      updatedAt: now,
    }).where(eq(channelConnections.id, existing.id));

    await tx.update(channelLinkAttempts)
      .set({ state: "superseded", secretCiphertext: null, updatedAt: now })
      .where(and(
        eq(channelLinkAttempts.connectionId, existing.id),
        inArray(channelLinkAttempts.state, ["awaiting_telegram", "candidate_recorded"]),
      ));
  });
}

