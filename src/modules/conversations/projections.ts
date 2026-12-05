import { and, eq, sql } from "drizzle-orm";
import { channelBuyers, conversationDeliveries, conversationMessages, conversations } from "@/db/schema";
import type { ContextRef, ConversationView, DeliveryFailure, DeliveryStatus, MessageView } from "./contracts";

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
};

export function toMessageView(row: Omit<MessageView, "delivery"> & {
  deliveryStatus: DeliveryStatus; deliveryFailure: DeliveryFailure | null;
}): MessageView {
  const { deliveryStatus: status, deliveryFailure: failure, ...message } = row;
  return { ...message, delivery: { status, failure } };
}

export const messageDeliveryJoin = and(
  eq(conversationMessages.storeId, conversationDeliveries.storeId),
  eq(conversationMessages.conversationId, conversationDeliveries.conversationId),
  eq(conversationMessages.id, conversationDeliveries.messageId),
);
