import { and, eq } from "drizzle-orm";
import { channelBuyers, stores, users } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { AppError, requireMerchantAccess } from "@/modules/identity";
import type { ConversationActor } from "./contracts";
import { id } from "./validation";

export async function authorize(
  tx: Transaction, storeId: string, actor: ConversationActor, mode: "read" | "write",
) {
  if (actor.kind === "buyer") {
    const buyerId = id(actor.buyerId);
    const [row] = await tx.select({ status: stores.status }).from(stores)
      .innerJoin(channelBuyers, eq(channelBuyers.storeId, stores.id))
      .where(and(eq(stores.id, storeId), eq(channelBuyers.id, buyerId)))
      .for("share");
    if (!row || row.status !== "active") throw new AppError("forbidden", 403);
    await actor.channel(tx, storeId);
    return { role: "buyer" as const, actorId: buyerId, buyerId };
  }

  const userId = id(actor.kind === "dashboard" ? actor.principal.userId : actor.userId);
  // Share locks keep revocation, suspension and account disable ordered with persistence.
  const [user] = await tx.select({ status: users.status }).from(users)
    .where(eq(users.id, userId)).for("share");
  if (user?.status !== "active") throw new AppError("forbidden", 403);
  const access = await requireMerchantAccess(tx, { userId }, storeId, mode, { lock: true });
  if (actor.kind === "merchant_channel") {
    if (access.storeStatus !== "active") throw new AppError("forbidden", 403);
    await actor.channel(tx, storeId);
  }
  return { role: "merchant" as const, actorId: userId, buyerId: null };
}
