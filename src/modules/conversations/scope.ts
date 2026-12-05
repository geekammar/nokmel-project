import { and, eq } from "drizzle-orm";
import { channelBuyers, conversations, stores, users } from "@/db/schema";
import type { Executor } from "@/db/types";
import { AppError, assertUuid, requireMerchantAccess } from "../identity";
import type { ConversationActor } from "./contracts";

export async function assertConversationAccess(
  db: Executor,
  actor: ConversationActor,
  mode: "read" | "write",
) {
  const storeId = assertUuid(actor?.storeId, "storeId");
  if (actor.role === "buyer") {
    const buyerId = assertUuid(actor.buyerId, "buyerId");
    const query = db.select({ status: stores.status, displayName: channelBuyers.displayName })
      .from(channelBuyers)
      .innerJoin(stores, eq(stores.id, channelBuyers.storeId))
      .where(and(eq(channelBuyers.storeId, storeId), eq(channelBuyers.id, buyerId)))
      .limit(1);
    const [buyer] = await (mode === "write" ? query.for("share") : query);
    if (!buyer) throw new AppError("forbidden", 403);
    if (mode === "write" && buyer.status !== "active") throw new AppError("store_inactive", 409);
    return { actorId: buyerId, displayName: buyer.displayName };
  }
  if (actor.role !== "merchant" || !actor.principal) throw new AppError("forbidden", 403);
  const actorId = assertUuid(actor.principal.userId, "userId");
  await requireMerchantAccess(db, actor.principal, storeId, mode, mode === "write" ? { lock: true } : undefined);
  const query = db.select({ id: users.id }).from(users)
    .where(and(eq(users.id, actorId), eq(users.status, "active"))).limit(1);
  const [user] = await (mode === "write" ? query.for("share") : query);
  if (!user) throw new AppError("forbidden", 403);
  return { actorId, displayName: null };
}

export function conversationScope(actor: ConversationActor, conversationId: string) {
  return and(
    eq(conversations.storeId, actor.storeId),
    eq(conversations.id, conversationId),
    actor.role === "buyer" ? eq(conversations.buyerId, actor.buyerId) : undefined,
  );
}
