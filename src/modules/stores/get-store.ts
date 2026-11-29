import { eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { stores } from "@/db/schema";
import { AppError, assertUuid, requirePlatformAdmin, type Principal } from "../identity";

export type AdminStoreDetail = {
  id: string;
  name: string;
  status: "draft" | "active" | "suspended";
  createdAt: Date;
};

export async function getStoreForAdmin(
  db: Database,
  actor: Principal | null,
  storeId: unknown,
): Promise<AdminStoreDetail> {
  requirePlatformAdmin(actor);
  const id = assertUuid(storeId, "storeId");
  const [store] = await db
    .select({
      id: stores.id,
      name: stores.name,
      status: stores.status,
      createdAt: stores.createdAt,
    })
    .from(stores)
    .where(eq(stores.id, id))
    .limit(1);
  if (!store) throw new AppError("not_found", 404);
  return store;
}
