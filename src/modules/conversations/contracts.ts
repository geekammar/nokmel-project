import type { Transaction } from "@/db/types";
import type { ConversationContextSnapshot, conversationDeliveries } from "@/db/schema";
import { AppError, type Principal } from "../identity";

export const CONVERSATION_TEXT_LIMIT = 1500;
export const CONVERSATION_EXCERPT_LIMIT = 160;
export const CONVERSATION_PAGE_LIMIT = 25;
export const CONVERSATION_RECENT_PAGE_LIMIT = 10;
export const CONVERSATION_MESSAGES_PER_MINUTE = 10;
export const CONVERSATION_BUYER_MESSAGES_PER_STORE_MINUTE = 300;

export type ConversationStatus = "waiting_for_merchant" | "waiting_for_buyer" | "closed";
export type ConversationRole = "buyer" | "merchant";
export type ConversationContext =
  | { type: "store" | "cart" }
  | { type: "product" | "order"; id: string };

export type ConversationActor =
  | { role: "buyer"; buyerId: string; storeId: string }
  | { role: "merchant"; principal: Principal; storeId: string };

export type ConversationSource =
  | { kind: "workspace"; operationKey: string }
  | { kind: "adapter"; namespace: string; operationKey: string; messageKey?: string };

export type DeliveryTarget =
  | { route: "dashboard" }
  | {
      route: "notification_bot" | "store_bot" | "buyer_store_bot";
      destinationKey: string;
      activationStamp: string;
    };

export type RecordedMessage = {
  conversationId: string;
  messageId: string;
  sequence: number;
  replayed: boolean;
};

export type ConversationWritePorts = {
  /**
   * Database-only authorizer for trusted adapter input. Revalidates the participant,
   * connection, role and explicit parent binding in this transaction, including replays.
   * A replay must be allowed to reference its already consumed prompt.
   */
  authorizeAdapter?: (tx: Transaction, input: { replay: boolean }) => Promise<void>;
  /** Database-only destination resolution. Called once per accepted new message. */
  resolveDelivery?: (
    tx: Transaction,
    input: { storeId: string; buyerId: string; recipientRole: ConversationRole },
  ) => Promise<DeliveryTarget | null>;
  /** Insert inbound mapping and consume the explicit prompt atomically with the message. */
  recordAdapterMessage?: (tx: Transaction, input: Omit<RecordedMessage, "replayed">) => Promise<void>;
};

export type DeliveryState = (typeof conversationDeliveries.$inferSelect)["status"];
export type DeliveryFailureCode = NonNullable<(typeof conversationDeliveries.$inferSelect)["failureCode"]>;
export type DeliveryView = {
  status: DeliveryState;
  route: DeliveryTarget["route"];
  failureCode: DeliveryFailureCode | null;
};

export type ConversationView = {
  id: string;
  buyerDisplayName: string | null;
  context: ConversationContext;
  snapshot: ConversationContextSnapshot;
  status: ConversationStatus;
  version: number;
  lastActivityAt: string;
  closedAt: string | null;
};

export type ConversationMessageView = {
  id: string;
  sequence: number;
  sender: ConversationRole;
  parentMessageId: string | null;
  text: string;
  createdAt: string;
  delivery: DeliveryView | null;
};

export type ConversationInboxItem = ConversationView & {
  lastMessage: { excerpt: string; sender: ConversationRole; delivery: DeliveryView | null } | null;
};

export class ConversationConflict extends AppError {
  constructor(
    readonly reason: "source_collision" | "thread_closed" | "newer_thread" | "stale_version",
    readonly replacementConversationId?: string,
  ) {
    super(reason === "stale_version" ? "stale_revision" : "conflict", 409);
  }
}
