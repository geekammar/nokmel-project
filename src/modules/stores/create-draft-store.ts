import { eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { stores } from "@/db/schema";
import { AppError, requirePlatformAdmin, type Principal } from "../identity";
import { findOperation, lockOperation, recordOperation } from "./operation-key";
import { assertOperationKey, assertStoreName } from "./validation";

export type CreatedStore = {
  store: { id: string; name: string; status: "draft" | "active" | "suspended" };
  replayed: boolean;
};

export async function createDraftStore(
  db: Database,
  actor: Principal | null,
  input: { name: unknown; operationKey: unknown; now?: Date },
): Promise<CreatedStore> {
  const admin = requirePlatformAdmin(actor);
  const name = assertStoreName(input.name);
  const operationKey = assertOperationKey(input.operationKey);
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, admin.userId, "store.create", operationKey);
    const existing = await findOperation(tx, admin.userId, "store.create", operationKey);
    if (existing) {
      const storeId = typeof existing.storeId === "string" ? existing.storeId : "";
      const [store] = await tx
        .select({ id: stores.id, name: stores.name, status: stores.status })
        .from(stores)
        .where(eq(stores.id, storeId))
        .limit(1);
      if (!store) throw new AppError("conflict", 409);
      return { store, replayed: true };
    }

    const [store] = await tx
      .insert(stores)
      .values({
        name,
        status: "draft",
        createdBy: admin.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: stores.id, name: stores.name, status: stores.status });

    await recordOperation(
      tx,
      admin.userId,
      "store.create",
      operationKey,
      { storeId: store.id },
      now,
    );

    return { store, replayed: false };
  });
}
