import "server-only";

import { and, eq } from "drizzle-orm";
import { managedBotAttempts, managedBotEnrollments, memberships, stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { AppError, assertUuid, hasLockedActiveOwner, lockAdminSession, lockFounder, requirePlatformAdmin, type Principal } from "@/modules/identity";
import { founderRead } from "@/modules/founder-read-projections";

export function getManagedBotEnrollment(db: Database, sessionToken: string | undefined, storeIdValue: unknown) {
  return founderRead(db, sessionToken, async (tx) => {
    const storeId = assertUuid(storeIdValue, "storeId");
    const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, storeId)).limit(1);
    if (!store) throw new AppError("not_found", 404);
    const [enrollment] = await tx.select().from(managedBotEnrollments)
      .where(eq(managedBotEnrollments.storeId, storeId)).limit(1);
    return enrollment ?? null;
  });
}

export async function changeManagedBotEnrollment(db: Database, actor: Principal | null, input: {
  storeId: unknown; command: unknown; operationKey: unknown;
}) {
  const admin = requirePlatformAdmin(actor);
  const storeId = assertUuid(input.storeId, "storeId");
  const operationKey = assertUuid(input.operationKey, "operationKey");
  if (input.command !== "approve" && input.command !== "revoke" && input.command !== "restore") {
    throw new AppError("invalid_input", 400, { field: "command" });
  }
  const command = input.command;
  return db.transaction(async (tx) => {
    await lockFounder(tx, admin.userId);
    const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, storeId)).for("no key update").limit(1);
    const { now } = await lockAdminSession(tx, admin, true);
    if (!store) throw new AppError("not_found", 404);
    const [owner] = await tx.select({ userId: memberships.userId }).from(memberships).where(and(
      eq(memberships.storeId, storeId), eq(memberships.role, "owner"), eq(memberships.status, "active"),
    )).limit(1);
    if (!owner || !await hasLockedActiveOwner(tx, storeId, owner.userId)) throw new AppError("conflict", 409);
    const [current] = await tx.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, storeId)).for("update").limit(1);
    if ((command === "approve" && current) || (command === "revoke" && current?.status !== "active") ||
        (command === "restore" && current?.status !== "revoked")) throw new AppError("conflict", 409);
    let status: "active" | "revoked" = "active";
    if (command === "revoke") status = "revoked";
    if (current) {
      await tx.update(managedBotEnrollments).set({
        ownerId: owner.userId,
        status,
        approvedBy: admin.userId,
        approvedAt: command === "restore" ? now : current.approvedAt,
        telegramUserId: current.ownerId === owner.userId ? current.telegramUserId : null,
        revokedAt: status === "revoked" ? now : null,
        reviewedAt: now,
      }).where(eq(managedBotEnrollments.storeId, storeId));
    } else {
      await tx.insert(managedBotEnrollments).values({
        storeId, ownerId: owner.userId, status, approvedBy: admin.userId,
        approvedAt: now, reviewedAt: now,
      });
    }
    if (command === "revoke" || current?.ownerId !== owner.userId) {
      await tx.update(managedBotAttempts).set({ revokedAt: now, challengeCiphertext: null })
        .where(and(eq(managedBotAttempts.storeId, storeId), eq(managedBotAttempts.ownerId, current?.ownerId ?? owner.userId)));
    }
    await appendAdministrativeAudit(tx, {
      action: `store.managed_bots.${command}` as "store.managed_bots.approve" | "store.managed_bots.revoke" | "store.managed_bots.restore",
      actorUserId: admin.userId, targetId: storeId, operationId: operationKey,
      outcome: "succeeded", reason: command === "revoke" ? "security" : "operator_request",
    });
    return { storeId, ownerId: owner.userId, status, reviewedAt: now, telegramUserId: current?.telegramUserId ?? null };
  });
}
