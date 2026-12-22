import { allowsStagingManagedOwner, hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { managedBotConfig } from "./managed-bot-config";
import { and, eq, gt, isNull } from "drizzle-orm";
import { managedBotAttempts } from "@/db/schema";
import type { Executor, Transaction } from "@/db/types";
import { AppError, hasLockedActiveOwner } from "../identity";
import type { ManagedBotPurpose } from "./managed-bot-config";

export async function activeManagedOwner(db: Executor, storeId: string, userId: string) {
  return allowsStagingManagedOwner(storeId, userId) && hasLockedActiveOwner(db, storeId, userId);
}

export async function lockManagedBinding(
  tx: Transaction,
  input: { id: string; storeId: string; ownerId: string; purpose: ManagedBotPurpose; now: Date },
) {
  // Check active store/owner first so lock order stays stores -> managed_bot_attempts.
  if (!(await activeManagedOwner(tx, input.storeId, input.ownerId))) {
    throw new AppError("forbidden", 403);
  }
  const [attempt] = await tx.select().from(managedBotAttempts).where(and(
    eq(managedBotAttempts.id, input.id),
    eq(managedBotAttempts.storeId, input.storeId),
    eq(managedBotAttempts.ownerId, input.ownerId),
    eq(managedBotAttempts.purpose, input.purpose),
    gt(managedBotAttempts.expiresAt, input.now),
    isNull(managedBotAttempts.revokedAt),
  )).for("update").limit(1);
  if (!attempt?.childBotId || !attempt.telegramUserId) throw new AppError("conflict", 409);
  if (hasStageManagedPolicy() && (attempt.managerBotId !== managedBotConfig(input.purpose).botId ||
      attempt.telegramUserId !== stagingManagedEnrollment()?.ownerTelegramId)) throw new AppError("forbidden", 403);
  return { botId: attempt.childBotId, telegramUserId: attempt.telegramUserId };
}

export async function assertManagedConfirmation(
  tx: Transaction,
  managedProvisioningId: string | null,
  storeId: string,
  ownerId: string,
) {
  if (!managedProvisioningId) {
    if (hasStageManagedPolicy()) throw new AppError("forbidden", 403);
    return;
  }
  // Connection and attempt are already locked. A concurrent revocation also
  // locks the connection and fences activation by suspending it after this commit.
  const [attempt] = await tx.select({ id: managedBotAttempts.id, purpose: managedBotAttempts.purpose, managerBotId: managedBotAttempts.managerBotId, telegramUserId: managedBotAttempts.telegramUserId }).from(managedBotAttempts)
    .where(and(
      eq(managedBotAttempts.id, managedProvisioningId),
      eq(managedBotAttempts.storeId, storeId),
      eq(managedBotAttempts.ownerId, ownerId),
      isNull(managedBotAttempts.revokedAt),
    )).limit(1);
  if (!attempt || !(await activeManagedOwner(tx, storeId, ownerId)) ||
      (hasStageManagedPolicy() && (attempt.managerBotId !== managedBotConfig(attempt.purpose).botId ||
      attempt.telegramUserId !== stagingManagedEnrollment()?.ownerTelegramId))) {
    throw new AppError("forbidden", 403);
  }
}
