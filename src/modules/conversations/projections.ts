import { and, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { channelBuyers, conversationDeliveries, conversationMessages, conversations } from "@/db/schema";
import type { ContextRef, ConversationView, DeliveryFailure, DeliveryStatus, MessageView } from "./contracts";
import { conversationLimits } from "./validation";

export const conversationFields = {
  id: conversations.id,
  buyerId: conversations.buyerId,
  buyerDisplayName: sql<string | null>`left(${channelBuyers.displayName}, 120)`,
  contextKind: conversations.contextKind,
  contextId: conversations.contextId,
  context: conversations.context,
  status: conversations.status,
  version: conversations.version,
  lastSeq: conversations.lastSeq,
  lastActivityAt: conversations.lastActivityAt,
  closedAt: conversations.closedAt,
};

export const conversationBuyerJoin = and(
  eq(conversations.storeId, channelBuyers.storeId),
  eq(conversations.buyerId, channelBuyers.id),
);

export function toConversationView(row: Omit<ConversationView, "contextRef"> & {
  contextKind: ContextRef["kind"]; contextId: string | null;
}): ConversationView {
  const { contextKind: kind, contextId, ...fields } = row;
  if (kind === "product" || kind === "order") {
    if (!contextId) throw new Error("Invalid conversation context");
    return { ...fields, contextRef: { kind, id: contextId } };
  }
  return { ...fields, contextRef: { kind } };
}

// Match the durable update predicate. Only known failures on customer-bound
// replies, within their existing budget and deadline, may be requeued.
export const retryableMerchantDelivery = and(
  eq(conversationDeliveries.recipientRole, "buyer"),
  eq(conversationDeliveries.status, "failed"),
  inArray(conversationDeliveries.failure, ["no_route", "blocked", "route_revoked", "rejected"]),
  gt(conversationDeliveries.expiresAt, sql`clock_timestamp()`),
  lt(conversationDeliveries.attempts, conversationLimits.maxDeliveryAttempts),
);

export const messageFields = {
  id: conversationMessages.id,
  conversationId: conversationMessages.conversationId,
  seq: conversationMessages.seq,
  senderRole: conversationMessages.senderRole,
  text: conversationMessages.text,
  parentId: conversationMessages.parentId,
  createdAt: conversationMessages.createdAt,
  deliveryStatus: conversationDeliveries.status,
  deliveryFailure: conversationDeliveries.failure,
  deliveryCanRetry: sql<boolean>`coalesce(${retryableMerchantDelivery}, false)`,
};

export function toMessageView(row: Omit<MessageView, "delivery"> & {
  deliveryStatus: DeliveryStatus; deliveryFailure: DeliveryFailure | null; deliveryCanRetry: boolean;
}): MessageView {
  const { deliveryStatus: status, deliveryFailure: failure, deliveryCanRetry, ...message } = row;
  return { ...message, delivery: { status, failure }, ...(deliveryCanRetry && { canRetryDelivery: true }) };
}

export const messageDeliveryJoin = and(
  eq(conversationMessages.storeId, conversationDeliveries.storeId),
  eq(conversationMessages.conversationId, conversationDeliveries.conversationId),
  eq(conversationMessages.id, conversationDeliveries.messageId),
);
