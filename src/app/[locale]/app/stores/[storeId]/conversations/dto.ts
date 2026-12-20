import type { ConversationView, MessageView } from "@/modules/conversations";
import type { ConversationDto, MessageDto } from "@/ui/conversation-types";

export function toConversationDto(conversation: ConversationView): ConversationDto {
  return {
    id: conversation.id,
    buyerId: conversation.buyerId,
    buyerDisplayName: conversation.buyerDisplayName,
    contextRef: conversation.contextRef,
    context: conversation.context,
    status: conversation.status,
    version: conversation.version,
    lastSeq: conversation.lastSeq,
    lastActivityAt: conversation.lastActivityAt.toISOString(),
    closedAt: conversation.closedAt?.toISOString() ?? null,
  };
}

export function toMessageDto(message: MessageView): MessageDto {
  return {
    id: message.id,
    conversationId: message.conversationId,
    seq: message.seq,
    senderRole: message.senderRole,
    text: message.text,
    parentId: message.parentId,
    createdAt: message.createdAt.toISOString(),
    delivery: message.delivery,
    ...(message.canRetryDelivery && { canRetryDelivery: true }),
  };
}
