import { isMerchantWriter } from "@/modules/identity";
import type { Database } from "@/db/types";
import { getBuyerCatalog } from "@/modules/catalog";
import { getMerchantAssistantOverview, getTelegramChannelStatus, type MerchantAssistantState } from "@/modules/channels";
import { loadCheckoutPolicy, loadSalesSettings } from "@/modules/checkout";
import type { Principal } from "@/modules/identity";
import { conversationsEnabled, listInbox } from "@/modules/conversations";
import {
  countOrdersNeedingAttention,
  countOrdersNeedingTransferReview,
  listMerchantOrders,
} from "@/modules/orders";
import { getStoreSettings } from "@/modules/stores";

export type SetupStepKey = "identity" | "catalog" | "storefrontBot" | "preview";

export type DraftHome = {
  kind: "draft";
  storeName: string;
  /** First incomplete required step; the preview step when all are done. */
  next: { key: SetupStepKey; href: string };
  steps: {
    identityDone: boolean;
    catalogDone: boolean;
    botDone: boolean;
    /** Same source and mapping as the Telegram settings page. */
    botState: StorefrontBotState;
    /** Verified Telegram bot username when linked; null otherwise. */
    botUsername: string | null;
    /** Quick authoring until a buyer-visible product exists; then the product list. */
    catalogHref: string;
  };
  assistantState: MerchantAssistantState;
  checkout: {
    fulfillment: "delivery" | "pickup";
    paymentMethods: readonly ("cod" | "manual_wallet")[];
    pickupPaymentBlocked: boolean;
  };
  allRequiredDone: boolean;
};

export type StorefrontBotState = "connected" | "needs-attention" | "linking" | "unlinked";

function storefrontBotState(
  connection: Awaited<ReturnType<typeof getTelegramChannelStatus>>["connection"],
): StorefrontBotState {
  if (connection?.status === "active") {
    return connection.buyerLink ? "connected" : "needs-attention";
  }
  if (connection?.status === "linking") return "linking";
  return "unlinked";
}

/**
 * none: the store never received an order; calm: it has orders and none needs
 * the merchant; attention: at least one order or transfer needs action.
 */
export type ActiveOrdersState = "none" | "calm" | "attention";

export type ActiveHome = {
  kind: "active";
  storeName: string;
  orderIntakePaused: boolean;
  canShareStorefront: boolean;
  /** Verified storefront buyer link only when sharing is allowed; null otherwise. */
  buyerLink: string | null;
  conversationsEligible: boolean;
  /** null when zero — the card is hidden, never a zero panel. */
  attentionOrdersCount: number | null;
  attentionTransfersCount: number | null;
  attentionConversationsCount: number | null;
  needsAttention: boolean;
  ordersState: ActiveOrdersState;
};

export type SuspendedHome = {
  kind: "suspended";
  storeName: string;
};

export type HomeViewModel = (DraftHome | ActiveHome | SuspendedHome) & { canWrite: boolean };

export function identityComplete(settings: {
  nameAr: string;
  nameEn: string;
  greetingAr: string;
  greetingEn: string;
  supportPhone: string;
}): boolean {
  return Boolean(
    settings.nameAr &&
      settings.nameEn &&
      settings.greetingAr &&
      settings.greetingEn &&
      settings.supportPhone,
  );
}

/**
 * Route-local view model for the merchant home. Every read is an existing
 * authorized, store-scoped module read; no new metrics beyond the counts the
 * home cards need. The shared shell stays counter-free.
 */
export async function loadHomeViewModel(
  db: Database,
  principal: Principal,
  storeId: string,
  locale: "ar" | "en",
): Promise<HomeViewModel> {
  const { settings, access } = await getStoreSettings(db, principal, storeId);
  const canWrite = isMerchantWriter(access.role);
  const storeName = locale === "ar"
    ? settings.nameAr || settings.name
    : settings.nameEn || settings.name;

  if (access.storeStatus === "suspended") {
    return { kind: "suspended", storeName, canWrite: false };
  }

  if (access.storeStatus === "draft") {
    const [catalog, channel, assistant, checkout] = await Promise.all([
      // Same authorized flow as Preview: settings access above establishes scope,
      // then the catalog checks whether there is something a buyer can see.
      getBuyerCatalog(db, storeId, { locale, limit: 1 }),
      getTelegramChannelStatus(db, principal, storeId),
      getMerchantAssistantOverview(db, principal, storeId),
      loadCheckoutPolicy(db, storeId),
    ]);
    const identityDone = identityComplete(settings);
    const catalogDone = catalog.items.length > 0;
    const botState = storefrontBotState(channel.connection);
    const botDone = botState === "connected";
    const base = `/${locale}/app/stores/${storeId}`;
    const productsHref = `${base}/products`;
    const catalogHref = catalogDone ? productsHref : `${productsHref}?new=1`;
    const next = !identityDone
      ? { key: "identity" as const, href: `${base}/settings/storefront` }
      : !catalogDone
        ? { key: "catalog" as const, href: catalogHref }
        : !botDone
          ? { key: "storefrontBot" as const, href: `${base}/settings/telegram?return=storefront#channel-title` }
          : { key: "preview" as const, href: `${base}/preview` };
    return {
      kind: "draft",
      storeName,
      canWrite,
      next,
      steps: {
        identityDone,
        catalogDone,
        botDone,
        botState,
        botUsername: channel.connection?.botUsername ?? null,
        catalogHref,
      },
      assistantState: assistant.readiness.state,
      checkout: {
        fulfillment: checkout.policy.fulfillment.method,
        paymentMethods: checkout.policy.payments.availableMethods,
        pickupPaymentBlocked: checkout.policy.payments.pickupPaymentReason !== null,
      },
      allRequiredDone: identityDone && catalogDone && botDone,
    };
  }

  const isConversationsEligible = conversationsEnabled(storeId);
  const [sales, attentionOrdersCount, attentionTransfersCount, attentionConversationsCount] = await Promise.all([
    loadSalesSettings(db, storeId),
    countOrdersNeedingAttention(db, principal, storeId),
    countOrdersNeedingTransferReview(db, principal, storeId),
    isConversationsEligible
      ? listInbox(db, { storeId, actor: { kind: "dashboard", principal }, limit: 1 }).then((inbox) => inbox.waitingForMerchant)
      : Promise.resolve(0),
  ]);
  const needsOrderAction = attentionOrdersCount > 0 || attentionTransfersCount > 0;
  const needsAttention = needsOrderAction || attentionConversationsCount > 0;
  // Only when quiet, distinguish a store with no order history from one with
  // existing orders. This bounded read is for existence, never a total.
  const [hasOrders, verifiedBuyerLink] = await Promise.all([
    needsOrderAction || listMerchantOrders(db, principal, storeId, { limit: 1 }).then(list => list.items.length > 0),
    // This branch is active-only and uses the same authorized, verified
    // buyerLink as My Store. Don't prompt sharing during paused intake.
    !needsAttention && sales.status === "active" && sales.orderIntakeEnabled
      ? getTelegramChannelStatus(db, principal, storeId).then(channel => channel.connection?.buyerLink ?? null)
      : Promise.resolve(null),
  ]);
  return {
    kind: "active",
    storeName,
    canWrite,
    orderIntakePaused: sales.status === "active" && !sales.orderIntakeEnabled,
    canShareStorefront: Boolean(verifiedBuyerLink),
    buyerLink: verifiedBuyerLink,
    conversationsEligible: isConversationsEligible,
    attentionOrdersCount: attentionOrdersCount > 0 ? attentionOrdersCount : null,
    attentionTransfersCount: attentionTransfersCount > 0 ? attentionTransfersCount : null,
    attentionConversationsCount: attentionConversationsCount > 0 ? attentionConversationsCount : null,
    needsAttention,
    ordersState: needsOrderAction ? "attention" : hasOrders ? "calm" : "none",
  };
}
