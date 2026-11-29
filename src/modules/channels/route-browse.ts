import type { Executor } from "@/db/types";
import {
  channelInquiries,
  type ChannelBuyer,
  type ChannelBuyerSession,
} from "@/db/schema";
import {
  assertBuyerSearchQuery,
  getBuyerCatalog,
  getBuyerCategory,
  getBuyerProduct,
} from "../catalog";
import {
  assertSellerQuestion,
  decodeChannelCallback,
  type ChannelCallback,
} from "./validation";
import {
  CHANNEL_PAGE_LIMIT,
  type ChannelNotice,
} from "./notices";
import { cursorStackOf } from "./buyer-session";
import {
  isCommand,
  parseLanguageCommand,
  parseStartCommand,
} from "./telegram-update";

export type SessionPatch = {
  view: "home" | "results" | "product";
  locale: "ar" | "en";
  categoryId: string | null;
  searchQuery: string | null;
  cursorStack: string[];
  productId: string | null;
  inputState: "none" | "search" | "ask_seller";
  pendingProductId: string | null;
  navigationRevision: number;
};

type RouteResult = {
  patch: Partial<SessionPatch>;
  notice: ChannelNotice;
  inquiryCreated?: boolean;
};

function patchOf(
  session: ChannelBuyerSession,
  overrides: Partial<SessionPatch> = {},
): SessionPatch {
  return {
    view: session.view,
    locale: session.locale,
    categoryId: session.categoryId,
    searchQuery: session.searchQuery,
    cursorStack: cursorStackOf(session),
    productId: session.productId,
    inputState: session.inputState,
    pendingProductId: session.pendingProductId,
    navigationRevision: session.navigationRevision,
    ...overrides,
  };
}

function homePatch(session: ChannelBuyerSession): SessionPatch {
  return patchOf(session, {
    view: "home",
    categoryId: null,
    searchQuery: null,
    cursorStack: [],
    productId: null,
    inputState: "none",
    pendingProductId: null,
    navigationRevision: session.navigationRevision + 1,
  });
}

function resultsPatch(
  session: ChannelBuyerSession,
  overrides: Partial<SessionPatch> = {},
): SessionPatch {
  return patchOf(session, {
    view: "results",
    productId: null,
    inputState: "none",
    pendingProductId: null,
    navigationRevision: session.navigationRevision + 1,
    ...overrides,
  });
}

export async function routeCallback(
  executor: Executor,
  input: {
    storeId: string;
    locale: "ar" | "en";
    session: ChannelBuyerSession;
    callback: ChannelCallback;
  },
): Promise<RouteResult> {
  const { session, callback } = input;
  if (callback.revision !== session.navigationRevision) {
    return { patch: {}, notice: "stale_menu" };
  }
  const nextRevision = session.navigationRevision + 1;

  switch (callback.action) {
    case "home":
      return { patch: homePatch(session), notice: "none" };
    case "browse":
      return {
        patch: resultsPatch(session, {
          categoryId: null,
          searchQuery: null,
          cursorStack: [],
        }),
        notice: "none",
      };
    case "search":
      return {
        patch: patchOf(session, {
          inputState: "search",
          pendingProductId: null,
          navigationRevision: nextRevision,
        }),
        notice: "search_prompt",
      };
    case "locale":
      return {
        patch: patchOf(session, {
          locale: callback.locale,
          navigationRevision: nextRevision,
        }),
        notice: "none",
      };
    case "category": {
      const category = await getBuyerCategory(executor, input.storeId, {
        locale: input.locale,
        categoryId: callback.id,
      });
      if (!category) return { patch: {}, notice: "stale_menu" };
      return {
        patch: resultsPatch(session, {
          categoryId: category.id,
          searchQuery: null,
          cursorStack: [],
        }),
        notice: "none",
      };
    }
    case "product": {
      const product = await getBuyerProduct(executor, input.storeId, {
        locale: input.locale,
        productId: callback.id,
      });
      if (!product) return { patch: homePatch(session), notice: "product_unavailable" };
      return {
        patch: patchOf(session, {
          view: "product",
          productId: product.id,
          inputState: "none",
          pendingProductId: null,
          navigationRevision: nextRevision,
        }),
        notice: "none",
      };
    }
    case "next": {
      if (session.view !== "results") return { patch: {}, notice: "stale_menu" };
      const stack = cursorStackOf(session);
      const page = await getBuyerCatalog(executor, input.storeId, {
        locale: input.locale,
        categoryId: session.categoryId,
        query: session.searchQuery,
        cursor: stack.at(-1),
        limit: CHANNEL_PAGE_LIMIT,
      });
      if (!page.nextCursor) {
        return {
          patch: patchOf(session, { navigationRevision: nextRevision }),
          notice: "none",
        };
      }
      return {
        patch: resultsPatch(session, { cursorStack: [...stack, page.nextCursor].slice(-20) }),
        notice: "none",
      };
    }
    case "previous": {
      if (session.view !== "results") return { patch: {}, notice: "stale_menu" };
      const stack = cursorStackOf(session);
      if (stack.length === 0) {
        return {
          patch: patchOf(session, { navigationRevision: nextRevision }),
          notice: "none",
        };
      }
      return {
        patch: resultsPatch(session, { cursorStack: stack.slice(0, -1) }),
        notice: "none",
      };
    }
    case "back": {
      if (session.view === "product") {
        return {
          patch: patchOf(session, {
            view: "results",
            productId: null,
            inputState: "none",
            pendingProductId: null,
            navigationRevision: nextRevision,
          }),
          notice: "none",
        };
      }
      if (session.view === "results") {
        return { patch: homePatch(session), notice: "none" };
      }
      return { patch: homePatch(session), notice: "none" };
    }
    case "ask_seller": {
      if (session.view !== "product" || !session.productId) {
        return { patch: {}, notice: "stale_menu" };
      }
      return {
        patch: patchOf(session, {
          inputState: "ask_seller",
          pendingProductId: session.productId,
          navigationRevision: nextRevision,
        }),
        notice: "seller_prompt",
      };
    }
    default:
      return { patch: {}, notice: "stale_menu" };
  }
}

export function routeCallbackData(value: unknown): ChannelCallback | null {
  return decodeChannelCallback(value);
}

export async function routeText(
  executor: Executor,
  input: {
    storeId: string;
    connectionId: string;
    updateId: number;
    buyer: ChannelBuyer;
    session: ChannelBuyerSession;
    text: string;
    now: Date;
  },
): Promise<RouteResult> {
  const { session, text } = input;

  if (isCommand(text)) {
    const start = parseStartCommand(text);
    if (start) return { patch: homePatch(session), notice: "none" };
    if (/^\/home(?:@[A-Za-z0-9_]+)?\s*$/.test(text.trim())) {
      return { patch: homePatch(session), notice: "none" };
    }
    if (/^\/browse(?:@[A-Za-z0-9_]+)?\s*$/.test(text.trim())) {
      return {
        patch: resultsPatch(session, {
          categoryId: null,
          searchQuery: null,
          cursorStack: [],
        }),
        notice: "none",
      };
    }
    if (/^\/search(?:@[A-Za-z0-9_]+)?\s*$/.test(text.trim())) {
      return {
        patch: patchOf(session, {
          inputState: "search",
          pendingProductId: null,
          navigationRevision: session.navigationRevision + 1,
        }),
        notice: "search_prompt",
      };
    }
    const language = parseLanguageCommand(text);
    if (language !== null) {
      const locale = language ?? (session.locale === "ar" ? "en" : "ar");
      return {
        patch: patchOf(session, {
          locale,
          navigationRevision: session.navigationRevision + 1,
        }),
        notice: "none",
      };
    }
    if (/^\/lang(?:@[A-Za-z0-9_]+)?\s*$/.test(text.trim())) {
      return {
        patch: patchOf(session, {
          locale: session.locale === "ar" ? "en" : "ar",
          navigationRevision: session.navigationRevision + 1,
        }),
        notice: "none",
      };
    }
    return { patch: {}, notice: "invalid_input" };
  }

  if (session.inputState === "search") {
    try {
      const query = assertBuyerSearchQuery(text);
      return {
        patch: resultsPatch(session, {
          categoryId: null,
          searchQuery: query,
          cursorStack: [],
        }),
        notice: "none",
      };
    } catch {
      return { patch: {}, notice: "search_prompt" };
    }
  }

  if (session.inputState === "ask_seller") {
    const productId = session.pendingProductId;
    if (!productId) {
      return { patch: homePatch(session), notice: "product_unavailable" };
    }
    const product = await getBuyerProduct(executor, input.storeId, {
      locale: session.locale,
      productId,
    });
    if (!product) {
      return { patch: homePatch(session), notice: "product_unavailable" };
    }
    let question: string;
    try {
      question = assertSellerQuestion(text);
    } catch {
      return { patch: {}, notice: "seller_prompt" };
    }
    await executor
      .insert(channelInquiries)
      .values({
        storeId: input.storeId,
        connectionId: input.connectionId,
        buyerId: input.buyer.id,
        sourceUpdateId: input.updateId,
        productId: product.id,
        productName: product.name,
        question,
        buyerUsername: input.buyer.username,
        status: "pending",
        createdAt: input.now,
      })
      .onConflictDoNothing();
    return {
      patch: patchOf(session, {
        inputState: "none",
        pendingProductId: null,
        navigationRevision: session.navigationRevision + 1,
      }),
      notice: "ask_seller_delivery",
      inquiryCreated: true,
    };
  }

  return { patch: {}, notice: "invalid_input" };
}

export function routeMedia(
  session: ChannelBuyerSession,
): RouteResult {
  if (session.inputState === "search") return { patch: {}, notice: "search_prompt" };
  if (session.inputState === "ask_seller") return { patch: {}, notice: "seller_prompt" };
  return { patch: {}, notice: "invalid_input" };
}
