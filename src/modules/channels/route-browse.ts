import type { Executor } from "@/db/types";
import {
  channelInquiries,
  type ChannelBuyer,
  type ChannelBuyerSession,
} from "@/db/schema";
import { AppError } from "../identity";
import {
  assertBuyerSearchQuery,
  getBuyerCatalog,
  getBuyerCategory,
  getBuyerProduct,
} from "../catalog";
import {
  addProductToCartTx,
  confirmCheckoutTx,
  getBuyerCart,
  listBuyerOrders,
  nextCheckoutStep,
  prepareCheckoutQuoteTx,
  setCartItemQuantityTx,
  setCartZoneTx,
  updateCartFieldTx,
  type BuyerActor,
  type CheckoutStepValue,
} from "../checkout";
import {
  assertSellerQuestion,
  decodeChannelCallback,
  type ChannelCallback,
  type CheckoutEditField,
} from "./validation";
import {
  CHANNEL_PAGE_LIMIT,
  type ChannelNotice,
} from "./notices";
import { cursorStackOf, ordersCursorStackOf } from "./buyer-session";
import {
  isCommand,
  parseLanguageCommand,
  parseStartCommand,
} from "./telegram-update";

export type SessionPatch = {
  view: "home" | "results" | "product" | "cart" | "checkout" | "orders";
  locale: "ar" | "en";
  categoryId: string | null;
  searchQuery: string | null;
  cursorStack: string[];
  productId: string | null;
  inputState: "none" | "search" | "ask_seller" | "checkout";
  pendingProductId: string | null;
  navigationRevision: number;
  checkoutStep: CheckoutStepValue | null;
  checkoutQuoteId: string | null;
  checkoutInputUpdateId: number | null;
  lastOrderId: string | null;
  ordersCursorStack: string[];
};

type RouteResult = {
  patch: Partial<SessionPatch>;
  notice: ChannelNotice;
  inquiryCreated?: boolean;
};

function actorOf(session: ChannelBuyerSession): BuyerActor {
  return { buyerId: session.buyerId, storeId: session.storeId };
}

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
    checkoutStep: session.checkoutStep,
    checkoutQuoteId: session.checkoutQuoteId,
    checkoutInputUpdateId: session.checkoutInputUpdateId,
    lastOrderId: session.lastOrderId,
    ordersCursorStack: ordersCursorStackOf(session),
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
    checkoutStep: null,
    checkoutQuoteId: null,
    checkoutInputUpdateId: null,
    ordersCursorStack: [],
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
    checkoutStep: null,
    checkoutQuoteId: null,
    checkoutInputUpdateId: null,
    ordersCursorStack: [],
    navigationRevision: session.navigationRevision + 1,
    ...overrides,
  });
}

function cartPatch(session: ChannelBuyerSession): SessionPatch {
  return patchOf(session, {
    view: "cart",
    inputState: "none",
    pendingProductId: null,
    checkoutStep: null,
    checkoutQuoteId: null,
    checkoutInputUpdateId: null,
    ordersCursorStack: [],
    navigationRevision: session.navigationRevision + 1,
  });
}

function checkoutPatch(
  session: ChannelBuyerSession,
  step: CheckoutStepValue,
  quoteId: string | null,
): SessionPatch {
  const inputState: SessionPatch["inputState"] =
    step === "name" || step === "phone" || step === "address" ? "checkout" : "none";
  return patchOf(session, {
    view: "checkout",
    inputState,
    pendingProductId: null,
    checkoutStep: step,
    checkoutQuoteId: quoteId,
    checkoutInputUpdateId: null,
    ordersCursorStack: [],
    navigationRevision: session.navigationRevision + 1,
  });
}

function ordersPatch(
  session: ChannelBuyerSession,
  cursorStack: string[],
): SessionPatch {
  return patchOf(session, {
    view: "orders",
    inputState: "none",
    pendingProductId: null,
    checkoutStep: null,
    checkoutQuoteId: null,
    checkoutInputUpdateId: null,
    ordersCursorStack: cursorStack.slice(-20),
    navigationRevision: session.navigationRevision + 1,
  });
}

function confirmedPatch(session: ChannelBuyerSession, orderId: string): SessionPatch {
  return patchOf(session, {
    view: "home",
    categoryId: null,
    searchQuery: null,
    cursorStack: [],
    productId: null,
    inputState: "none",
    pendingProductId: null,
    checkoutStep: null,
    checkoutQuoteId: null,
    checkoutInputUpdateId: null,
    lastOrderId: orderId,
    ordersCursorStack: [],
    navigationRevision: session.navigationRevision + 1,
  });
}

const CART_FIELDS: Record<CheckoutEditField, "customerName" | "customerPhone" | "addressText"> = {
  name: "customerName",
  phone: "customerPhone",
  address: "addressText",
  zone: "addressText",
};

function checkoutFailure(error: unknown, session: ChannelBuyerSession): RouteResult | null {
  if (!(error instanceof AppError)) return null;
  if (error.code === "checkout_stale") {
    return { patch: cartPatch(session), notice: "checkout_stale" };
  }
  if (error.code === "out_of_stock") {
    return { patch: cartPatch(session), notice: "checkout_out_of_stock" };
  }
  if (
    error.code === "cart_empty" ||
    error.code === "cart_unavailable" ||
    error.code === "checkout_incomplete" ||
    error.code === "zone_unavailable"
  ) {
    return { patch: cartPatch(session), notice: "checkout_unavailable" };
  }
  if (error.code === "not_found") {
    return { patch: {}, notice: "stale_menu" };
  }
  if (error.code === "store_inactive" || error.code === "store_suspended") {
    return { patch: homePatch(session), notice: "store_unavailable" };
  }
  return null;
}

async function reviewResult(
  executor: Executor,
  session: ChannelBuyerSession,
  actor: BuyerActor,
  now: Date,
  inputUpdateId: number | null = null,
): Promise<RouteResult> {
  try {
    const quote = await prepareCheckoutQuoteTx(executor, actor, { now });
    return {
      patch: {
        ...checkoutPatch(session, "review", quote.id),
        checkoutInputUpdateId: inputUpdateId,
      },
      notice: "none",
    };
  } catch (error) {
    if (error instanceof AppError && error.code === "zone_unavailable") {
      return { patch: checkoutPatch(session, "zone", null), notice: "checkout_unavailable" };
    }
    const failure = checkoutFailure(error, session);
    if (failure) return failure;
    throw error;
  }
}

export async function routeCallback(
  executor: Executor,
  input: {
    storeId: string;
    locale: "ar" | "en";
    session: ChannelBuyerSession;
    callback: ChannelCallback;
    now?: Date;
  },
): Promise<RouteResult> {
  const { session, callback } = input;
  const actor = actorOf(session);
  const now = input.now ?? new Date();

  if (callback.action === "confirm_cod") {
    try {
      const confirmed = await confirmCheckoutTx(executor, actor, {
        checkoutKey: callback.key,
        expectedVersion: callback.version,
      });
      return {
        patch: confirmedPatch(session, confirmed.order.id),
        notice: "order_confirmed",
      };
    } catch (error) {
      const failure = checkoutFailure(error, session);
      if (failure) return failure;
      throw error;
    }
  }

  if (callback.action === "receipt_home") {
    return { patch: homePatch(session), notice: "none" };
  }
  if (callback.action === "receipt_orders") {
    return { patch: ordersPatch(session, []), notice: "none" };
  }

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
          checkoutStep: null,
          checkoutQuoteId: null,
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
          checkoutStep: null,
          checkoutQuoteId: null,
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
            checkoutStep: null,
            checkoutQuoteId: null,
            navigationRevision: nextRevision,
          }),
          notice: "none",
        };
      }
      if (session.view === "cart") {
        return session.productId
          ? {
              patch: patchOf(session, {
                view: "product",
                inputState: "none",
                pendingProductId: null,
                checkoutStep: null,
                checkoutQuoteId: null,
                navigationRevision: nextRevision,
              }),
              notice: "none",
            }
          : { patch: homePatch(session), notice: "none" };
      }
      if (session.view === "checkout") {
        return { patch: cartPatch(session), notice: "none" };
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
          checkoutStep: null,
          checkoutQuoteId: null,
          navigationRevision: nextRevision,
        }),
        notice: "seller_prompt",
      };
    }
    case "add_to_cart": {
      if (session.view !== "product") return { patch: {}, notice: "stale_menu" };
      try {
        await addProductToCartTx(executor, actor, { productId: callback.id });
        return { patch: cartPatch(session), notice: "none" };
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
    }
    case "cart":
      return { patch: cartPatch(session), notice: "none" };
    case "qty": {
      if (session.view !== "cart") return { patch: {}, notice: "stale_menu" };
      try {
        await setCartItemQuantityTx(executor, actor, {
          skuId: callback.id,
          quantity: callback.quantity,
        });
        return { patch: cartPatch(session), notice: "none" };
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
    }
    case "remove_item": {
      if (session.view !== "cart") return { patch: {}, notice: "stale_menu" };
      try {
        await setCartItemQuantityTx(executor, actor, {
          skuId: callback.id,
          quantity: 0,
        });
        return { patch: cartPatch(session), notice: "none" };
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
    }
    case "checkout_start": {
      const cart = await getBuyerCart(executor, actor);
      if (!cart.cart || cart.items.length === 0) {
        return { patch: cartPatch(session), notice: "checkout_unavailable" };
      }
      const step = nextCheckoutStep(cart.cart);
      if (step === "review") {
        return reviewResult(executor, session, actor, now);
      }
      return { patch: checkoutPatch(session, step, null), notice: "none" };
    }
    case "checkout_edit": {
      if (session.view !== "checkout") return { patch: {}, notice: "stale_menu" };
      const step = callback.field === "zone" ? "zone" : callback.field;
      return {
        patch: checkoutPatch(session, step, null),
        notice: "none",
      };
    }
    case "zone": {
      if (session.view !== "checkout" || session.checkoutStep !== "zone") {
        return { patch: {}, notice: "stale_menu" };
      }
      try {
        await setCartZoneTx(executor, actor, { zoneId: callback.id });
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
      const cart = await getBuyerCart(executor, actor);
      if (!cart.cart) return { patch: cartPatch(session), notice: "checkout_unavailable" };
      const step = nextCheckoutStep(cart.cart);
      if (step === "review") return reviewResult(executor, session, actor, now);
      return { patch: checkoutPatch(session, step, null), notice: "none" };
    }
    case "orders":
      return { patch: ordersPatch(session, []), notice: "none" };
    case "orders_next": {
      if (session.view !== "orders") return { patch: {}, notice: "stale_menu" };
      const stack = ordersCursorStackOf(session);
      const page = await listOrdersPage(executor, actor, stack.at(-1));
      if (!page.nextCursor) {
        return { patch: patchOf(session, { navigationRevision: nextRevision }), notice: "none" };
      }
      return {
        patch: ordersPatch(session, [...stack, page.nextCursor]),
        notice: "none",
      };
    }
    case "orders_previous": {
      if (session.view !== "orders") return { patch: {}, notice: "stale_menu" };
      const stack = ordersCursorStackOf(session);
      if (stack.length === 0) {
        return { patch: patchOf(session, { navigationRevision: nextRevision }), notice: "none" };
      }
      return { patch: ordersPatch(session, stack.slice(0, -1)), notice: "none" };
    }
    default:
      return { patch: {}, notice: "stale_menu" };
  }
}

async function listOrdersPage(
  executor: Executor,
  actor: BuyerActor,
  cursor: string | undefined,
) {
  return listBuyerOrders(executor, actor, { limit: 5, cursor });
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
  const actor = actorOf(session);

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
          checkoutStep: null,
          checkoutQuoteId: null,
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

  if (session.inputState === "checkout") {
    if (session.checkoutInputUpdateId === input.updateId) {
      return { patch: {}, notice: "none" };
    }
    const step = session.checkoutStep;
    if (step !== "name" && step !== "phone" && step !== "address") {
      return { patch: {}, notice: "checkout_invalid" };
    }
    try {
      await updateCartFieldTx(executor, actor, {
        field: CART_FIELDS[step],
        value: text,
        now: input.now,
      });
    } catch (error) {
      if (error instanceof AppError && error.code === "invalid_input") {
        return { patch: {}, notice: "checkout_invalid" };
      }
      const failure = checkoutFailure(error, session);
      if (failure) return failure;
      throw error;
    }
    const cart = await getBuyerCart(executor, actor);
    if (!cart.cart) return { patch: cartPatch(session), notice: "checkout_unavailable" };
    const next = nextCheckoutStep(cart.cart);
    if (next === "review") {
      return reviewResult(executor, session, actor, input.now, input.updateId);
    }
    return {
      patch: {
        ...checkoutPatch(session, next, null),
        checkoutInputUpdateId: input.updateId,
      },
      notice: "none",
    };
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
  if (session.inputState === "checkout") return { patch: {}, notice: "checkout_invalid" };
  return { patch: {}, notice: "invalid_input" };
}
