import { isDiscoveryProductionService } from "@/shared/staging-discovery";
import { hasStageManagedPolicy, allowsStagingManagedOwner, requestsDirectStagingTelegram, stagingManagedEnrollment } from "@/shared/staging-managed";
import { managedBotConfig } from "./managed-bot-config";
import { and, eq, gt, isNull } from "drizzle-orm";
import { managedBotAttempts, managedBotEnrollments } from "@/db/schema";
import type { Executor, Transaction } from "@/db/types";
import { AppError, hasLockedActiveOwner } from "../identity";
import type { ManagedBotPurpose } from "./managed-bot-config";

export async function activeManagedOwner(db: Executor, storeId: string, userId: string) {
  return hasLockedActiveOwner(db, storeId, userId);
}

/** An active owner with explicit Founder authorization for managed-bot use. */
export async function activeEnrolledManagedOwner(db: Executor, storeId: string, userId: string) {
  if (!allowsStagingManagedOwner(storeId, userId) || !await hasLockedActiveOwner(db, storeId, userId)) return false;
  const [enrollment] = await db.select({ status: managedBotEnrollments.status, ownerId: managedBotEnrollments.ownerId, telegramUserId: managedBotEnrollments.telegramUserId })
    .from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, storeId)).limit(1);
  if (enrollment?.status !== "active" || enrollment.ownerId !== userId) return false;
  if (isDiscoveryProductionService()) return /^[1-9]\d{0,19}$/.test(enrollment.telegramUserId ?? "");
  // Keep the private Staging Telegram test actor pin, but do not bind enrollment
  // to a single environment-provided store/owner pair.
  if (hasStageManagedPolicy()) {
    if (stagingManagedEnrollment()?.mode === "discovery") return /^[1-9]\d{0,19}$/.test(enrollment.telegramUserId ?? "");
    const actor = process.env.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID;
    if (requestsDirectStagingTelegram() && enrollment.telegramUserId !== stagingManagedEnrollment()?.ownerTelegramId) return false;
    if (actor && enrollment.telegramUserId && enrollment.telegramUserId !== actor) return false;
  }
  return true;
}

/**
 * Narrow pre-proof eligibility for two operations only: creating a managed-bot
 * challenge attempt (managedBotAttempt) and accepting the authenticated manager
 * Start update that binds the owner's Telegram identity (managed-bot-webhook).
 *
 * A real Founder approval creates an active enrollment with telegramUserId=null;
 * the identity is only ever written by the manager challenge under row locks.
 * The armed isolated direct-test window may therefore admit that not-yet-bound
 * state here, but only when the pinned owner actor resolves. A bound identity
 * must still equal the pin, and every post-proof callsite keeps the strict
 * activeEnrolledManagedOwner equality: provisioning, confirmation, child
 * ingress, notification delivery, recovery and disconnection are unchanged.
 */
export async function preProofManagedOwnerEligible(db: Executor, storeId: string, userId: string) {
  if (!allowsStagingManagedOwner(storeId, userId) || !await hasLockedActiveOwner(db, storeId, userId)) return false;
  const [enrollment] = await db.select({ status: managedBotEnrollments.status, ownerId: managedBotEnrollments.ownerId, telegramUserId: managedBotEnrollments.telegramUserId })
    .from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, storeId)).limit(1);
  if (enrollment?.status !== "active" || enrollment.ownerId !== userId) return false;
  if (hasStageManagedPolicy()) {
    if (stagingManagedEnrollment()?.mode === "discovery") return enrollment.telegramUserId === null || /^[1-9]\d{0,19}$/.test(enrollment.telegramUserId);
    const actor = process.env.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID;
    if (requestsDirectStagingTelegram()) {
      // Fail closed unless the isolated direct-test scope fully resolves: an
      // unresolved pin must never admit an unbound enrollment.
      const pinned = stagingManagedEnrollment()?.ownerTelegramId;
      if (!pinned || (enrollment.telegramUserId !== null && enrollment.telegramUserId !== pinned)) return false;
      return true;
    }
    if (actor && enrollment.telegramUserId && enrollment.telegramUserId !== actor) return false;
  }
  return true;
}

export async function managedTelegramIdentityMatches(db: Executor, storeId: string, ownerId: string, telegramUserId: string) {
  const [enrollment] = await db.select({ telegramUserId: managedBotEnrollments.telegramUserId, status: managedBotEnrollments.status, ownerId: managedBotEnrollments.ownerId })
    .from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, storeId)).limit(1);
  return enrollment?.status === "active" && enrollment.ownerId === ownerId &&
    !!enrollment.telegramUserId && enrollment.telegramUserId === telegramUserId;
}

export async function lockManagedBinding(
  tx: Transaction,
  input: { id: string; storeId: string; ownerId: string; purpose: ManagedBotPurpose; now: Date },
) {
  // Check active store/owner first so lock order stays stores -> managed_bot_attempts.
  if (!(await activeEnrolledManagedOwner(tx, input.storeId, input.ownerId))) {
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
  if (!attempt?.childBotId || !attempt.telegramUserId ||
      !(await managedTelegramIdentityMatches(tx, input.storeId, input.ownerId, attempt.telegramUserId))) throw new AppError("conflict", 409);
  if (isDiscoveryProductionService() && attempt.managerBotId !== managedBotConfig(input.purpose).botId) throw new AppError("forbidden", 403);
  if (hasStageManagedPolicy() && (attempt.managerBotId !== managedBotConfig(input.purpose).botId ||
      (stagingManagedEnrollment()?.mode !== "discovery" && attempt.telegramUserId !== process.env.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID))) throw new AppError("forbidden", 403);
  return { botId: attempt.childBotId, telegramUserId: attempt.telegramUserId };
}

export async function assertManagedConfirmation(
  tx: Transaction,
  managedProvisioningId: string | null,
  storeId: string,
  ownerId: string,
) {
  if (!managedProvisioningId) {
    if (hasStageManagedPolicy() || isDiscoveryProductionService()) throw new AppError("forbidden", 403);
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
  if (!attempt || !attempt.telegramUserId || !(await managedTelegramIdentityMatches(tx, storeId, ownerId, attempt.telegramUserId)) || !(await activeEnrolledManagedOwner(tx, storeId, ownerId)) ||
      (isDiscoveryProductionService() && attempt.managerBotId !== managedBotConfig(attempt.purpose).botId) ||
      (hasStageManagedPolicy() && (attempt.managerBotId !== managedBotConfig(attempt.purpose).botId ||
      (stagingManagedEnrollment()?.mode !== "discovery" && attempt.telegramUserId !== process.env.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID)))) {
    throw new AppError("forbidden", 403);
  }
}
