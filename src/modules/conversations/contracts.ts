import { type ProductNameSnapshot } from "@/shared/product-name-snapshot";
import type { Transaction } from "@/db/types";
import type { Principal } from "@/modules/identity";

export type SenderRole = "buyer" | "merchant";
export type ConversationStatus = "waiting_for_merchant" | "waiting_for_buyer" | "closed";
export type ContextRef =
  | { kind: "store" | "cart" | "shipping" }
  | { kind: "product" | "order"; id: string };
export type ContextSnapshot =
  | { kind: "store" }
  | { kind: "cart"; itemCount: number }
  | { kind: "shipping"; itemCount: number }
  | (ProductNameSnapshot & { kind: "product"; priceMinor?: number })
  | { kind: "order"; number: string };

/** Construct at a trusted boundary, never deserialize an actor from a request body. */
export type ConversationActor =
  | { kind: "buyer"; buyerId: string; channel: ChannelAuthorization }
  | { kind: "dashboard"; principal: Principal }
  | { kind: "merchant_channel"; userId: string; channel: ChannelAuthorization };

/** Database-only: assert current sender, channel, binding and feature eligibility or throw. */
export type ChannelAuthorization = (tx: Transaction, storeId: string) => Promise<void>;

export type MessageSource =
  | { kind: "dashboard"; operationKey: string }
  | { kind: "channel"; endpoint: string; updateKey: string; messageKey: string };

/** Opaque, server-selected routing metadata. A transport must revalidate it before a send. */
export type RelayRoute = { kind: "relay"; destination: string; stamp: string };
export type DeliveryRoute = RelayRoute | { kind: "unavailable" };
export type DeliveryStatus = "pending" | "claimed" | "sent" | "failed" | "unknown";
export type DeliveryFailure = "no_route" | "blocked" | "route_revoked" | "rejected" | "retry_exhausted"
  | "expired" | "ambiguous";

export type DeliveryView = { status: DeliveryStatus; failure: DeliveryFailure | null };
export type MessageView = {
  id: string;
  conversationId: string;
  seq: number;
  senderRole: SenderRole;
  text: string;
  parentId: string | null;
  createdAt: Date;
  delivery: DeliveryView;
  canRetryDelivery?: boolean;
};
export type ConversationView = {
  id: string;
  buyerId: string;
  buyerDisplayName: string | null;
  contextRef: ContextRef;
  context: ContextSnapshot;
  status: ConversationStatus;
  version: number;
  lastSeq: number;
  lastActivityAt: Date;
  closedAt: Date | null;
};

export type InboxCursor = { priority: 0 | 1; activityAt: string; id: string };
export type HistoryCursor = { conversationId: string; beforeSeq: number };
export type AppendResult = { message: MessageView; replayed: boolean };

export type AppendInput = {
  storeId: string;
  actor: ConversationActor;
  source: MessageSource;
  text: string;
  route: DeliveryRoute;
  /**
   * DB-only adapter write on first append (consume prompt, persist inbound mapping).
   * Throw to roll back the entire append. Authorize on every invocation via actor.channel.
   */
  afterAppend?: (tx: Transaction, message: MessageView) => Promise<void>;
};

export type OpenInput = Omit<AppendInput, "actor"> & {
  actor: Extract<ConversationActor, { kind: "buyer" }>;
  context: ContextRef;
};
export type ReplyInput = AppendInput & { conversationId: string; parentId: string };

export type DeliveryFence = { storeId: string; deliveryId: string; token: string };
export type DeliveryClaim = DeliveryFence & {
  conversationId: string;
  buyerId: string;
  message: MessageView;
  parent: { id: string; excerpt: string } | null;
  recipientRole: SenderRole;
  route: RelayRoute;
  attempts: number;
  expiresAt: Date;
  leaseUntil: Date;
};
export type DeliveryOutcome =
  | { kind: "sent"; externalMessageId: string; map?: (tx: Transaction) => Promise<void> }
  | { kind: "retry"; delaySeconds: number }
  | { kind: "unknown" }
  | {
    kind: "failed";
    failure: "blocked" | "route_revoked" | "rejected";
    fallback?: RelayRoute;
    recordFailure?: (tx: Transaction, startedAt: Date) => Promise<void>;
  };
