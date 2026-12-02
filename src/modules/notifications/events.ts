import { and, eq } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import {
  notificationEvents,
  type NotificationEvent,
} from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { loadActiveMerchantTarget } from "./targets";

export async function loadNotificationEvent(
  executor: Executor,
  storeIdValue: unknown,
  eventIdValue: unknown,
): Promise<NotificationEvent | null> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const eventId = assertUuid(eventIdValue, "eventId");
  const [event] = await executor
    .select()
    .from(notificationEvents)
    .where(
      and(
        eq(notificationEvents.storeId, storeId),
        eq(notificationEvents.id, eventId),
      ),
    )
    .limit(1);
  return event ?? null;
}

export type RecoveredNotificationEvent = {
  event: NotificationEvent;
  replayed: boolean;
};

export async function recoverNotificationEvent(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    eventId: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<RecoveredNotificationEvent> {
  const storeId = assertUuid(input.storeId, "storeId");
  const eventId = assertUuid(input.eventId, "eventId");
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const now = input.now ?? new Date();
  const operation = `notifications.recover:${access.storeId}:${eventId}`;

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const recorded = await findOperation(tx, actor!.userId, operation, operationKey);
    if (recorded) {
      const existing = await loadNotificationEvent(tx, access.storeId, eventId);
      if (!existing) throw new AppError("not_found", 404);
      return { event: existing, replayed: true };
    }

    const [event] = await tx
      .select()
      .from(notificationEvents)
      .where(
        and(
          eq(notificationEvents.storeId, access.storeId),
          eq(notificationEvents.id, eventId),
        ),
      )
      .for("update")
      .limit(1);
    if (!event) throw new AppError("not_found", 404);
    if (event.status === "sent") throw new AppError("notification_already_sent", 409);
    if (
      event.status === "processing" &&
      event.leaseUntil &&
      event.leaseUntil.getTime() > now.getTime()
    ) {
      throw new AppError("notification_delivery_busy", 409);
    }
    if (!["unknown", "failed", "superseded", "abandoned"].includes(event.status)) {
      throw new AppError("notification_recovery_not_allowed", 409);
    }

    const target = await loadActiveMerchantTarget(tx, access.storeId);
    if (!target) throw new AppError("notification_target_inactive", 409);

    const [updated] = await tx
      .update(notificationEvents)
      .set({
        status: "pending",
        targetId: target.id,
        targetGeneration: target.generation,
        attempts: 0,
        nextAttemptAt: now,
        leaseUntil: null,
        leaseToken: event.leaseToken + 1,
        leaseOwner: null,
        lastErrorCode: null,
        lastAttemptAt: null,
        sentAt: null,
        terminalAt: null,
        updatedAt: now,
      })
      .where(
        and(
          eq(notificationEvents.storeId, access.storeId),
          eq(notificationEvents.id, eventId),
        ),
      )
      .returning();

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      {
        eventId,
        storeId: access.storeId,
        targetId: target.id,
        targetGeneration: target.generation,
      },
      now,
    );
    return { event: updated, replayed: false };
  });
}
