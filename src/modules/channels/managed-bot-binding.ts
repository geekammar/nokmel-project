import { and, eq, gt, isNull, ne } from "drizzle-orm";
import { managedBotAttempts, memberships, stores, users } from "@/db/schema";
import type { Executor, Transaction } from "@/db/types";
import { AppError } from "../identity";
import type { ManagedBotPurpose } from "./managed-bot-config";

export async function activeManagedOwner(db: Executor, storeId: string, userId: string) {
  const [owner] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .innerJoin(stores, eq(stores.id, memberships.storeId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(
      eq(memberships.storeId, storeId),
      eq(memberships.userId, userId),
      eq(memberships.role, "owner"),
      eq(memberships.status, "active"),
      eq(users.status, "active"),
      ne(stores.status, "suspended"),
    ))
    .for("share")
    .limit(1);
  return Boolean(owner);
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
  return { botId: attempt.childBotId, telegramUserId: attempt.telegramUserId };
}

export async function assertManagedConfirmation(
  tx: Transaction,
  managedProvisioningId: string | null,
  storeId: string,
  ownerId: string,
) {
  if (!managedProvisioningId) return;
  // Connection and attempt are already locked. A concurrent revocation also
  // locks the connection and fences activation by suspending it after this commit.
  const [attempt] = await tx.select({ id: managedBotAttempts.id }).from(managedBotAttempts)
    .where(and(
      eq(managedBotAttempts.id, managedProvisioningId),
      eq(managedBotAttempts.storeId, storeId),
      eq(managedBotAttempts.ownerId, ownerId),
      isNull(managedBotAttempts.revokedAt),
    )).limit(1);
  if (!attempt || !(await activeManagedOwner(tx, storeId, ownerId))) {
    throw new AppError("forbidden", 403);
  }
}
