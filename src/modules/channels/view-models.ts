import type { BuyerCatalogItem } from "../catalog";
import type { PaymentMethodValue } from "../payments";
import type { BuyerOrder, BuyerOrderWithLines, CheckoutStepValue } from "../checkout";

export type ChannelNavigationAction = "home" | "back";

export type ChannelHomeView = {
  kind: "home";
  storeName: string;
  greeting: string;
  coverMediaId: string | null;
  storefrontOrder?: string[];
  hasMoreCategories?: boolean;
  categoryLayout?: "grouped" | "expanded";
  cartCount: number;
  hasOffers?: boolean;
  contactUsername?: string | null;
  hiddenEntries: string[];
  categories: { id: string; name: string }[];
};

export type ChannelResultsView = {
  kind: "results";
  page?: number;
  catalogKind?: "search" | "browse";
  cartCount: number;
  title: string;
  items: BuyerCatalogItem[];
  hasPrevious: boolean;
  hasNext: boolean;
};

export type ChannelProductView = {
  kind: "product";
  product: BuyerCatalogItem & { availableQuantity?: number };
  cartQuantity: number;
  selectingQuantity?: boolean;
  photoIndex?: number;
  imageMediaIds?: string[];
  cartCount: number;
  maxUnitsPerSku?: number;
};

export type ChannelCartItemView = {
  skuId: string;
  productId: string;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
};

export type ChannelCartView = {
  kind: "cart";
  items: (ChannelCartItemView & { availableQuantity: number | null; unavailable?: boolean; priceChanged?: boolean; quantityLimit?: number })[];
  shippingFeeMinor?: number | null;
  page?: number;
  editor?: { skuId: string | null } | null;
  subtotalMinor: number;
  currency: "EGP";
  fulfillmentMethod?: "delivery" | "pickup";
  pickupInstructions?: string | null;
  quantityLimitExceeded?: boolean;
  paymentUnavailable?: boolean;
};

export type ChannelQuoteLineView = {
  skuId: string;
  name: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
};

export type ChannelQuoteView = {
  id: string;
  version: number;
  checkoutKey: string;
  fulfillmentMethod: "delivery" | "pickup";
  pickupInstructions: string | null;
  paymentMethod: "cod" | "manual_wallet";
  paymentRecipientName: string | null;
  paymentRecipientPhone: string | null;
  paymentInstructions: string | null;
  paymentExpiresAt: Date | null;
  customerName: string | null;
  customerPhone: string | null;
  customerNameRequirement: "required" | "optional" | "hidden";
  customerPhoneRequirement: "required" | "optional" | "hidden";
  addressText: string | null;
  zoneName: string | null;
  shippingFeeMinor: number;
  subtotalMinor: number;
  totalMinor: number;
  currency: "EGP";
  lines: ChannelQuoteLineView[];
};

export type ChannelCheckoutView = {
  kind: "checkout";
  step: CheckoutStepValue;
  items: ChannelCartItemView[];
  subtotalMinor: number;
  shippingFeeMinor: number;
  totalMinor: number;
  currency: "EGP";
  fulfillmentMethod: "delivery" | "pickup";
  pickupInstructions: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerNameRequirement: "required" | "optional" | "hidden";
  customerPhoneRequirement: "required" | "optional" | "hidden";
  addressText: string | null;
  zoneId: string | null;
  zoneName: string | null;
  paymentMethod: "cod" | "manual_wallet" | null;
  paymentMethods: PaymentMethodValue[];
  quantityLimitExceeded?: boolean;
  hideZoneChooser?: boolean;
  zoneSearch?: boolean;
  zoneSearchTruncated?: boolean;
  zones: { id: string; name: string; feeMinor: number; destinations: string[]; suggested?: boolean }[];
  otherAreaAvailable: boolean;
  otherAreaSelected?: boolean;
  otherAreaFeeMinor: number | null;
  quote: ChannelQuoteView | null;
};

export type ChannelOrdersView = {
  kind: "orders";
  items: BuyerOrder[];
  hasPrevious: boolean;
  hasNext: boolean;
};

export type ChannelView =
  | { kind: "categories"; categories: ChannelHomeView["categories"]; cartCount: number; hasPrevious: boolean; hasNext: boolean }
  | { kind: "languages" }
  | ChannelHomeView
  | ChannelResultsView
  | ChannelProductView
  | ChannelCartView
  | ChannelCheckoutView
  | ChannelOrdersView
  | { kind: "order_detail"; order: BuyerOrderWithLines; contactUsername?: string | null };

export type ChannelViewNavigation = {
  home: ChannelNavigationAction;
  back: ChannelNavigationAction | null;
};
