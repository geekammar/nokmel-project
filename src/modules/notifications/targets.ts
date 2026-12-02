import { and, eq } from "drizzle-orm";
import type { Executor } from "@/db/types";
import {
  notificationTargets,
  type NotificationTarget,
} from "@/db/schema";

export const MERCHANT_TARGET_KIND = "merchant" as const;

export async function loadActiveMerchantTarget(
  executor: Executor,
  storeId: string,
): Promise<NotificationTarget | null> {
  const [target] = await executor
    .select()
    .from(notificationTargets)
    .where(
      and(
        eq(notificationTargets.storeId, storeId),
        eq(notificationTargets.kind, MERCHANT_TARGET_KIND),
        eq(notificationTargets.active, true),
      ),
    )
    .limit(1);
  return target ?? null;
}

export async function loadTarget(
  executor: Executor,
  storeId: string,
  targetId: string,
): Promise<NotificationTarget | null> {
  const [target] = await executor
    .select()
    .from(notificationTargets)
    .where(
      and(
        eq(notificationTargets.storeId, storeId),
        eq(notificationTargets.id, targetId),
      ),
    )
    .limit(1);
  return target ?? null;
}

export async function activateMerchantTargetTx(
  executor: Executor,
  input: {
    storeId: string;
    botId: string;
    generation: number;
    now: Date;
  },
): Promise<NotificationTarget> {
  const [target] = await executor
    .insert(notificationTargets)
    .values({
      storeId: input.storeId,
      kind: MERCHANT_TARGET_KIND,
      botId: input.botId,
      generation: input.generation,
      active: true,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoUpdate({
      target: [notificationTargets.storeId, notificationTargets.kind],
      set: {
        botId: input.botId,
        generation: input.generation,
        active: true,
        updatedAt: input.now,
      },
    })
    .returning();
  return target;
}

export async function deactivateMerchantTargetTx(
  executor: Executor,
  input: { storeId: string; now: Date },
): Promise<void> {
  await executor
    .update(notificationTargets)
    .set({ active: false, updatedAt: input.now })
    .where(
      and(
        eq(notificationTargets.storeId, input.storeId),
        eq(notificationTargets.kind, MERCHANT_TARGET_KIND),
      ),
    );
}
