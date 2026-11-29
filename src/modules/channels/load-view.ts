import type { Executor } from "@/db/types";
import type { ChannelBuyerSession } from "@/db/schema";
import type { PublicStorefront } from "../stores";
import {
  getBuyerCatalog,
  getBuyerCategory,
  getBuyerProduct,
  listBuyerCategories,
} from "../catalog";
import type { ChannelView } from "./view-models";
import { CHANNEL_PAGE_LIMIT } from "./notices";
import { cursorStackOf } from "./buyer-session";
import { channelBotCopy } from "./copy";

export type LoadedChannelView = {
  view: ChannelView;
  unavailableProduct: boolean;
};

export async function loadChannelView(
  executor: Executor,
  storefront: PublicStorefront,
  session: ChannelBuyerSession,
): Promise<LoadedChannelView> {
  const copy = channelBotCopy[session.locale];
  const requestedProduct = session.view === "product";
  if (session.view === "product" && session.productId) {
    const product = await getBuyerProduct(executor, storefront.id, {
      locale: session.locale,
      productId: session.productId,
    });
    if (product) return { view: { kind: "product", product }, unavailableProduct: false };
  }
  if (session.view === "results") {
    const stack = cursorStackOf(session);
    const page = await getBuyerCatalog(executor, storefront.id, {
      locale: session.locale,
      categoryId: session.categoryId,
      query: session.searchQuery,
      cursor: stack.at(-1),
      limit: CHANNEL_PAGE_LIMIT,
    });
    let title = copy.browse;
    if (session.searchQuery) {
      title = copy.searchResults(session.searchQuery);
    } else if (session.categoryId) {
      const category = await getBuyerCategory(executor, storefront.id, {
        locale: session.locale,
        categoryId: session.categoryId,
      });
      if (category) title = category.name;
    }
    return {
      view: {
        kind: "results",
        title,
        items: page.items,
        hasPrevious: stack.length > 0,
        hasNext: page.nextCursor !== null,
      },
      unavailableProduct: false,
    };
  }
  const categories = await listBuyerCategories(executor, storefront.id, {
    locale: session.locale,
    limit: 8,
  });
  return {
    view: {
      kind: "home",
      storeName:
        session.locale === "ar"
          ? storefront.nameAr || storefront.name
          : storefront.nameEn || storefront.name,
      greeting: session.locale === "ar" ? storefront.greetingAr : storefront.greetingEn,
      coverMediaId: storefront.coverMediaId,
      categories: categories.map((category) => ({ id: category.id, name: category.name })),
    },
    unavailableProduct: requestedProduct,
  };
}
