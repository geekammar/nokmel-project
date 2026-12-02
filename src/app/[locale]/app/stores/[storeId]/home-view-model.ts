import type { Database } from "@/db/types";
import { countPublishedProducts, listCategories } from "@/modules/catalog";
import { getTelegramChannelStatus } from "@/modules/channels";
import type { Principal } from "@/modules/identity";
import { getNotificationDeliveryOverview } from "@/modules/notifications";
import {
  countOrdersNeedingAttention,
  countOrdersNeedingTransferReview,
} from "@/modules/orders";
import { getStoreSettings } from "@/modules/stores";

export type SetupStepKey = "identity" | "catalog" | "storefrontBot" | "preview";

export type DraftHome = {
  kind: "draft";
  storeName: string;
  /** First incomplete required step; the preview step when all are done. */
  next: { key: SetupStepKey; href: string } | null;
  steps: {
    identityDone: boolean;
    catalogDone: boolean;
    botDone: boolean;
    /** `products/categories` when no category exists, else `products`. */
    catalogHref: string;
    /** true when no category exists yet — the catalog step starts with one. */
    catalogNeedsCategory: boolean;
  };
  notificationBotSet: boolean;
  allRequiredDone: boolean;
};

export type ActiveHome = {
  kind: "active";
  storeName: string;
  /** null when zero — the card is hidden, never a zero panel. */
  attentionOrdersCount: number | null;
  attentionTransfersCount: number | null;
  empty: boolean;
};

export type SuspendedHome = {
  kind: "suspended";
  storeName: string;
};

export type HomeViewModel = DraftHome | ActiveHome | SuspendedHome;

function identityComplete(settings: {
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
  const storeName = locale === "ar"
    ? settings.nameAr || settings.name
    : settings.nameEn || settings.name;

  if (access.storeStatus === "suspended") {
    return { kind: "suspended", storeName };
  }

  if (access.storeStatus === "draft") {
    const [categories, publishedCount, channel, notifications] = await Promise.all([
      listCategories(db, principal, storeId),
      countPublishedProducts(db, principal, storeId),
      getTelegramChannelStatus(db, principal, storeId),
      getNotificationDeliveryOverview(db, principal, storeId),
    ]);
    const identityDone = identityComplete(settings);
    const catalogDone = publishedCount > 0;
    const botDone = channel.connection?.status === "active";
    const base = `/${locale}/app/stores/${storeId}`;
    const next = !identityDone
      ? { key: "identity" as const, href: `${base}/settings/storefront` }
      : !catalogDone
        ? {
            key: "catalog" as const,
            href:
              categories.length === 0
                ? `${base}/products/categories`
                : `${base}/products`,
          }
        : !botDone
          ? { key: "storefrontBot" as const, href: `${base}/settings/telegram` }
          : { key: "preview" as const, href: `${base}/preview` };
    return {
      kind: "draft",
      storeName,
      next,
      steps: {
        identityDone,
        catalogDone,
        botDone,
        catalogHref:
          categories.length === 0
            ? `${base}/products/categories`
            : `${base}/products`,
        catalogNeedsCategory: categories.length === 0,
      },
      notificationBotSet: notifications.bot !== null,
      allRequiredDone: identityDone && catalogDone && botDone,
    };
  }

  const [attentionOrdersCount, attentionTransfersCount] = await Promise.all([
    countOrdersNeedingAttention(db, principal, storeId),
    countOrdersNeedingTransferReview(db, principal, storeId),
  ]);
  return {
    kind: "active",
    storeName,
    attentionOrdersCount: attentionOrdersCount > 0 ? attentionOrdersCount : null,
    attentionTransfersCount: attentionTransfersCount > 0 ? attentionTransfersCount : null,
    empty: attentionOrdersCount === 0 && attentionTransfersCount === 0,
  };
}
