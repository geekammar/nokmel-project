import { isManagerIdentity } from "./manager-identities";
import { assertManagedConfirmation } from "./managed-bot-binding";
import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { channelConnections, channelLinkAttempts, stores } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { buyerStoreLink, type TelegramChannelStatus } from "./connections";

export type ConfirmedTelegramLink = {
  status: TelegramChannelStatus;
  replayed: boolean;
};

export async function confirmTelegramBotLink(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    connectionId: unknown;
    attemptId: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<ConfirmedTelegramLink> {
  const storeId = assertUuid(input.storeId, "storeId");
  const connectionId = assertUuid(input.connectionId, "connectionId");
  const attemptId = assertUuid(input.attemptId, "attemptId");
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const now = input.now ?? new Date();
  const operation = `channel.telegram.confirm:${access.storeId}`;

  const outcome = await db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      if (existing.connectionId !== connectionId || existing.attemptId !== attemptId) {
        throw new AppError("conflict", 409);
      }
      return { replayed: true as const, expired: false as const };
    }

    // Founder draft activation locks the store before its readiness witness.
    // Managed confirmation also checks the store; take that lock first to
    // avoid a store -> connection / connection -> store deadlock.
    const [store] = await tx.select({ id: stores.id, status: stores.status })
      .from(stores).where(eq(stores.id, access.storeId)).for("share").limit(1);
    if (!store) throw new AppError("not_found", 404);
    if (store.status === "suspended") throw new AppError("store_suspended", 403);

    const [connection] = await tx
      .select()
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.id, connectionId),
          eq(channelConnections.storeId, access.storeId),
          eq(channelConnections.provider, "telegram"),
        ),
      )
      .for("update")
      .limit(1);
    if (!connection) throw new AppError("not_found", 404);

    const [attempt] = await tx
      .select()
      .from(channelLinkAttempts)
      .where(
        and(
          eq(channelLinkAttempts.id, attemptId),
          eq(channelLinkAttempts.connectionId, connection.id),
          eq(channelLinkAttempts.storeId, access.storeId),
        ),
      )
      .for("update")
      .limit(1);
    if (!attempt) throw new AppError("not_found", 404);

    await assertManagedConfirmation(tx, attempt.managedProvisioningId, storeId, actor!.userId);
    if (isManagerIdentity(connection.providerBotId, connection.botUsername)) throw new AppError("channel_bot_taken", 409);
    if (attempt.state === "confirmed") {
      return { replayed: true as const, expired: false as const };
    }
    if (connection.status === "active") {
      throw new AppError("channel_already_connected", 409);
    }
    if (attempt.state === "ambiguous") {
      throw new AppError("channel_link_ambiguous", 409);
    }
    if (attempt.state === "expired" || attempt.state === "superseded") {
      throw new AppError("channel_link_expired", 409);
    }
    if (attempt.expiresAt.getTime() <= now.getTime()) {
      await tx
        .update(channelLinkAttempts)
        .set({ state: "expired", secretCiphertext: null, updatedAt: now })
        .where(eq(channelLinkAttempts.id, attempt.id));
      return { replayed: false as const, expired: true as const };
    }
    if (
      attempt.state !== "candidate_recorded" ||
      !attempt.candidateTelegramUserId ||
      !attempt.candidateChatId
    ) {
      throw new AppError("channel_link_pending", 409);
    }
    if (!connection.providerVerifiedAt || !connection.providerBotId || !connection.botUsername) {
      throw new AppError("channel_link_pending", 409);
    }

    await tx
      .update(channelLinkAttempts)
      .set({
        state: "confirmed",
        secretCiphertext: null,
        confirmedByUserId: actor!.userId,
        confirmedAt: now,
        updatedAt: now,
      })
      .where(eq(channelLinkAttempts.id, attempt.id));

    await tx
      .update(channelConnections)
      .set({
        status: "active",
        linkedTelegramUserId: attempt.candidateTelegramUserId,
        linkedTelegramChatId: attempt.candidateChatId,
        linkedTelegramUsername: attempt.candidateUsername,
        activatedAt: now,
        updatedAt: now,
      })
      .where(eq(channelConnections.id, connection.id));

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { connectionId: connection.id, attemptId: attempt.id, storeId: access.storeId },
      now,
    );
    return { replayed: false as const, expired: false as const };
  });

  if (outcome.expired) throw new AppError("channel_link_expired", 409);

  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  const [attempt] = await db
    .select()
    .from(channelLinkAttempts)
    .where(eq(channelLinkAttempts.id, attemptId))
    .limit(1);
  if (!connection) throw new AppError("not_found", 404);

  return {
    status: {
      connection: {
        id: connection.id,
        status: connection.status,
        botUsername: connection.botUsername,
        providerBotId: connection.providerBotId,
        activatedAt: connection.activatedAt,
        linkedTelegramUsername: connection.linkedTelegramUsername,
        buyerLink: buyerStoreLink(connection),
      },
      attempt: attempt
        ? {
            id: attempt.id,
            state:
              attempt.state === "awaiting_telegram" ||
              attempt.state === "candidate_recorded" ||
              attempt.state === "confirmed" ||
              attempt.state === "expired" ||
              attempt.state === "ambiguous" ||
              attempt.state === "superseded"
                ? attempt.state
                : "expired",
            expiresAt: attempt.expiresAt,
            deepLink: null,
            candidate:
              attempt.candidateTelegramUserId && attempt.candidateChatId
                ? {
                    telegramUserId: attempt.candidateTelegramUserId,
                    username: attempt.candidateUsername,
                    displayName: attempt.candidateDisplayName,
                  }
                : null,
          }
        : null,
    },
    replayed: outcome.replayed,
  };
}
