import { type ProductNameSnapshot } from "@/shared/product-name-snapshot";
export type ConversationStatus = "waiting_for_merchant" | "waiting_for_buyer" | "closed";
export type SenderRole = "buyer" | "merchant";
export type DeliveryStatus = "pending" | "claimed" | "sent" | "failed" | "unknown";
export type DeliveryFailure =
  | "no_route"
  | "blocked"
  | "route_revoked"
  | "rejected"
  | "retry_exhausted"
  | "expired"
  | "ambiguous";

export type ConversationContext =
  | { kind: "store" }
  | { kind: "cart"; itemCount: number }
  | { kind: "shipping"; itemCount: number }
  | (ProductNameSnapshot & { kind: "product" })
  | { kind: "order"; number: string };

export type ConversationDto = {
  id: string;
  buyerId: string;
  buyerDisplayName: string | null;
  contextRef: { kind: "store" | "cart" | "shipping" } | { kind: "product" | "order"; id: string };
  context: ConversationContext;
  status: ConversationStatus;
  version: number;
  lastSeq: number;
  lastActivityAt: string;
  closedAt: string | null;
};

export type MessageDto = {
  id: string;
  conversationId: string;
  seq: number;
  senderRole: SenderRole;
  text: string;
  parentId: string | null;
  createdAt: string;
  delivery: { status: DeliveryStatus; failure: DeliveryFailure | null };
  canRetryDelivery?: boolean;
};

export type EndpointStatus =
  | "ready"
  | "disabled"
  | "not_configured"
  | "inactive"
  | "revoked"
  | "stale"
  | "unpaired"
  | "untested"
  | "fallback_off"
  | "unavailable";

export type RouteReadinessDto = {
  featureEnabled: boolean;
  dashboardOnly?: true;
  hasDeliveryPreference?: boolean;
  merchantRelayDisabled: boolean;
  storeBotFallbackEnabled: boolean;
  primary: "notification_bot" | "store_bot" | "dashboard";
  notificationBot: {
    status: EndpointStatus;
    configured: boolean;
    active: boolean;
    consented: boolean;
    tested: boolean;
    reuseAvailable: boolean;
  };
  storeBot: {
    status: EndpointStatus;
    configured: boolean;
    active: boolean;
    consented: boolean;
    reuseAvailable: boolean;
  };
  buyerReply: { status: "ready" | "unavailable" };
  deliveryHealth: { pending: number; sent: number; failed: number; unknown: number };
};
