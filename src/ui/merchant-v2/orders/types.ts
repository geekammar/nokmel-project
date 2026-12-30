import type { OrdersCopy } from "@/i18n/orders";

export type OrderFulfillmentStatus = keyof OrdersCopy["labels"]["fulfillment"];
export type OrderPaymentStatus = keyof OrdersCopy["labels"]["payment"];
export type OrderCommandName = keyof OrdersCopy["labels"]["command"];
export type OrderNextActionKey = keyof OrdersCopy["next"]["actions"] | null;
export type OrderNextReasonKey = keyof OrdersCopy["next"]["reasons"];
export type OrderSource = keyof OrdersCopy["labels"]["source"];
export type OrderFulfillmentMethod = "delivery" | "pickup";
export type OrderPaymentMethod = "cod" | "manual_wallet";

export type OrderNextActionView = {
  action: OrderNextActionKey;
  reason: OrderNextReasonKey;
  needsAttention: boolean;
};

export type MerchantOrderListItemView = {
  id: string;
  orderNumber: string;
  fulfillmentStatus: OrderFulfillmentStatus;
  fulfillmentMethod: OrderFulfillmentMethod;
  paymentStatus: OrderPaymentStatus;
  customerName: string | null;
  totalMinor: number;
  currency: "EGP";
  controlledCod?: boolean;
  needsAttention: boolean;
  paymentException: boolean;
  nextAction: OrderNextActionView;
  createdAt: Date;
};

export type MerchantOrderListView = {
  items: MerchantOrderListItemView[];
  nextCursor: string | null;
};

export type OrderLineView = {
  id: string;
  skuCode: string;
  name?: string | null;
  nameAr: string | null;
  nameEn: string | null;
  nameLocale?: "ar" | "en" | null;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
};

export type OrderEventViewModel = {
  id: string;
  command: OrderCommandName;
  fromFulfillmentStatus: OrderFulfillmentStatus;
  toFulfillmentStatus: OrderFulfillmentStatus;
  toPaymentStatus: OrderPaymentStatus;
  orderRevision: number;
  source: OrderSource;
  actorEmail: string;
  note: string | null;
  addressBefore: string | null;
  addressAfter: string | null;
  createdAt: Date;
};

export type PaymentEvidenceEntryView = {
  evidence: {
    id: string;
    kind: "reference" | "screenshot";
    senderPhone: string;
    referenceText: string | null;
    submittedAt: Date;
    late: boolean;
  };
  review: {
    decision: "verified" | "rejected";
    reason: string;
    reviewerEmail: string;
    reviewedAt: Date;
  } | null;
};

export type OrderPaymentSummaryView = {
  method: OrderPaymentMethod;
  status: OrderPaymentStatus;
  recipientName: string | null;
  recipientPhone: string | null;
  expiresAt: Date | null;
  exceptionOpen: boolean;
  evidence: PaymentEvidenceEntryView | null;
  lateEvidence: PaymentEvidenceEntryView | null;
};

export type OrderDetailViewModel = {
  id: string;
  storeId: string;
  orderNumber: string;
  fulfillmentStatus: OrderFulfillmentStatus;
  fulfillmentMethod: OrderFulfillmentMethod;
  paymentStatus: OrderPaymentStatus;
  currency: "EGP";
  subtotalMinor: number;
  shippingFeeMinor: number;
  totalMinor: number;
  inventoryTracking: boolean;
  customerName: string | null;
  customerPhone: string | null;
  addressText: string | null;
  zoneNameAr: string | null;
  zoneNameEn: string | null;
  pickupInstructionsAr: string | null;
  pickupInstructionsEn: string | null;
  carrier: string | null;
  trackingNumber: string | null;
  cancellationReason: string | null;
  deliveryFailureReason: string | null;
  codFollowUpNote: string | null;
  stockReturnedAt: Date | null;
  revision: number;
  controlledCod?: boolean;
  needsAttention: boolean;
  canOperate: boolean;
  availableCommands: OrderCommandName[];
  nextAction: OrderNextActionView;
  createdAt: Date;
  access: {
    role: string;
    storeStatus: "draft" | "active" | "suspended";
  };
  payment: OrderPaymentSummaryView;
  lines: OrderLineView[];
  events: OrderEventViewModel[];
};
