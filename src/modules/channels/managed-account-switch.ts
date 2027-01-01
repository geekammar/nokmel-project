import { and, eq, gt, isNotNull, isNull, ne, or } from "drizzle-orm";
import { channelConnections, managedBotAttempts, notificationBots } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { isDiscoveryProductionEnabled } from "@/shared/staging-discovery";
import { stagingManagedEnrollment } from "@/shared/staging-managed";

export const SWITCH_PENDING = "switch-account-v1";

export function switchEnabled() {
  return stagingManagedEnrollment()?.mode === "discovery" || isDiscoveryProductionEnabled();
}

// Enrollment is shared. Never repoint an installed bot or another pending flow.
// The caller holds the store and attempt locks, both at consent and at proof.
export async function switchSafe(tx: Transaction, storeId: string, id: string, now: Date) {
  if (!switchEnabled()) return false;
  for (const table of [channelConnections, notificationBots]) {
    const [bot] = await tx.select({ status: table.status, verified: table.providerVerifiedAt, botId: table.providerBotId })
      .from(table).where(and(eq(table.storeId, storeId), eq(table.provider, "telegram"))).for("update").limit(1);
    if (bot && (bot.status === "active" || bot.verified || bot.botId)) return false;
  }
  const [other] = await tx.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(and(
    eq(managedBotAttempts.storeId, storeId), ne(managedBotAttempts.id, id), isNull(managedBotAttempts.revokedAt),
    or(gt(managedBotAttempts.expiresAt, now), isNotNull(managedBotAttempts.childBotId),
      isNotNull(managedBotAttempts.provisionedAt)),
  )).limit(1);
  return !other;
}
