import { and, eq, sql } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { operationKeys } from "@/db/schema";

export async function lockOperation(
  executor: Executor,
  actorUserId: string,
  operation: string,
  key: string,
): Promise<void> {
  const lockKey = `${actorUserId}:${operation}:${key}`;
  await executor.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
}

export async function findOperation(
  executor: Executor,
  actorUserId: string,
  operation: string,
  key: string,
): Promise<Record<string, unknown> | null> {
  const [row] = await executor
    .select({ result: operationKeys.result })
    .from(operationKeys)
    .where(
      and(
        eq(operationKeys.actorUserId, actorUserId),
        eq(operationKeys.operation, operation),
        eq(operationKeys.key, key),
      ),
    )
    .limit(1);
  return row?.result ?? null;
}

export async function recordOperation(
  executor: Executor,
  actorUserId: string,
  operation: string,
  key: string,
  result: Record<string, unknown>,
  now = new Date(),
): Promise<void> {
  await executor.insert(operationKeys).values({
    actorUserId,
    operation,
    key,
    result,
    createdAt: now,
  });
}

export async function claimOperation(
  executor: Executor,
  actorUserId: string,
  operation: string,
  key: string,
  result: Record<string, unknown>,
  now = new Date(),
): Promise<boolean> {
  const [row] = await executor
    .insert(operationKeys)
    .values({
      actorUserId,
      operation,
      key,
      result,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ key: operationKeys.key });
  return row !== undefined;
}

export async function updateOperation(
  executor: Executor,
  actorUserId: string,
  operation: string,
  key: string,
  result: Record<string, unknown>,
): Promise<void> {
  await executor
    .update(operationKeys)
    .set({ result })
    .where(
      and(
        eq(operationKeys.actorUserId, actorUserId),
        eq(operationKeys.operation, operation),
        eq(operationKeys.key, key),
      ),
    );
}
