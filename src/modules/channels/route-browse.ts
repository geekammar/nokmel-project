import { assertControlledItems, controlledCodRequested, isControlledOrder } from "../controlled-cod";
import { checkoutIntake } from "../checkout";
import { isStagingOptionalDeliveryAreaEnabled } from "@/shared/staging-delivery";
import type { Executor } from "@/db/types";
import {
  channelInquiries,
  type ChannelBuyer,
  type ChannelBuyerSession,
} from "@/db/schema";
import { getPublicStorefront, listEnabledShippingZones } from "../stores";
import { AppError } from "../identity";
import {
  assertBuyerSearchQuery,
  getBuyerCatalog,
  getBuyerCategory,
  getBuyerProduct,
  listBuyerCategories,
} from "../catalog";
import {
  addProductToCartTx,
  confirmCheckoutTx,
  getBuyerCart,
  getCartItemQuantity,
  getBuyerOrder,
  getCartStockShortages,
  loadCheckoutPolicy,
  loadOrderByCheckoutKey,
  listBuyerOrders,
  nextCheckoutStep,
  prepareCheckoutQuoteTx,
  quantityLimitExceeded,
  setCartItemQuantityTx,
  setCartOtherAreaTx,
  setCartPaymentMethodTx,
  setCartZoneTx,
  clearCartOtherAreaTx,
  skipCartFieldTx,
  updateCartFieldTx,
  type BuyerActor,
  type CheckoutStepValue,
} from "../checkout";
import {
  openManualPaymentAttemptTx,
  recordPaymentSenderPhoneTx,
  submitManualPaymentEvidenceTx,
} from "../payments";
import {
  assertSellerQuestion,
  isUuid,
  decodeChannelCallback,
  type ChannelCallback,
} from "./validation";
import {
  CATEGORY_PAGE_SIZE,
  CART_PAGE_SIZE,
  ORDERS_PAGE_SIZE,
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
  view: ChannelBuyerSession["view"];
  languageReturnView: ChannelBuyerSession["languageReturnView"];
  locale: "ar" | "en";
  categoryId: string | null;
  searchQuery: string | null;
  offersOnly: boolean;
  cursorStack: string[];
  productId: string | null;
  productPhotoIndex: number;
  cartPage: number;
  cartEditor: ChannelBuyerSession["cartEditor"];
  inputState: "none" | "search" | "ask_seller" | "checkout";
  pendingProductId: string | null;
  navigationRevision: number;
  simpleView: boolean;
  checkoutStep: CheckoutStepValue | null;
  checkoutQuoteId: string | null;
  checkoutZoneQuery: string | null;
  checkoutInputUpdateId: number | null;
  paymentOrderId: string | null;
  paymentStep: "sender_phone" | "proof" | null;
  paymentInputUpdateId: number | null;
  lastOrderId: string | null;
  ordersCursorStack: string[];
};

export type RouteResult = {
  patch: Partial<SessionPatch>;
  notice: ChannelNotice;
  inquiryCreated?: boolean;
  paymentOrderId?: string;
  paymentEvidenceId?: string;
  paymentProofFileId?: string;
};

function actorOf(session: ChannelBuyerSession, scoped?: BuyerActor): BuyerActor {
  if (scoped && scoped.storeId === session.storeId && scoped.buyerId === session.buyerId) return scoped;
  return { buyerId: session.buyerId, storeId: session.storeId };
}

function patchOf(
  session: ChannelBuyerSession,
  overrides: Partial<SessionPatch> = {},
): SessionPatch {
  return {
    view: session.view,
    languageReturnView: session.languageReturnView,
    locale: session.locale,
    categoryId: session.categoryId,
    searchQuery: session.searchQuery,
    offersOnly: session.offersOnly,
    cursorStack: cursorStackOf(session),
    productId: session.productId,
    productPhotoIndex: session.productPhotoIndex,
    cartPage: session.cartPage,
    cartEditor: session.cartEditor,
    inputState: session.inputState,
    pendingProductId: session.pendingProductId,
    navigationRevision: session.navigationRevision,
    simpleView: session.simpleView,
    checkoutStep: session.checkoutStep,
    checkoutQuoteId: session.checkoutQuoteId,
    checkoutZoneQuery: session.checkoutZoneQuery,
    checkoutInputUpdateId: session.checkoutInputUpdateId,
    paymentOrderId: session.paymentOrderId,
    paymentStep:
      session.paymentStep === "sender_phone" || session.paymentStep === "proof"
        ? session.paymentStep
        : null,
    paymentInputUpdateId: session.paymentInputUpdateId,
    lastOrderId: session.lastOrderId,
    ordersCursorStack: ordersCursorStackOf(session),
    ...overrides,
  };
}

const NO_PAYMENT = {
  paymentOrderId: null,
  paymentStep: null,
  paymentInputUpdateId: null,
} as const;

function homePatch(session: ChannelBuyerSession): SessionPatch {
  return patchOf(session, {
    view: "home",
    languageReturnView: null,
    offersOnly: false,
    categoryId: null,
    searchQuery: null,
    cursorStack: [],
    productId: null,
    productPhotoIndex: 0,
    inputState: "none",
    pendingProductId: null,
    checkoutStep: null,
    checkoutQuoteId: null,
    checkoutInputUpdateId: null,
    ...NO_PAYMENT,
    ordersCursorStack: [],
    navigationRevision: session.navigationRevision + 1,
  });
}

export async function resumeConversationShopping(executor: Executor, session: ChannelBuyerSession): Promise<RouteResult> {
  const recovery: RouteResult = {
    patch: { navigationRevision: session.navigationRevision + 1 },
    notice: "conversation_storefront_recovery",
  };
  if (session.inputState !== "none" || session.paymentStep || session.view === "checkout") return recovery;
  if (session.view === "product" && session.productId) {
    const product = await getBuyerProduct(executor, session.storeId, { productId: session.productId, locale: session.locale });
    if (!product) return { ...await resumeShopping(executor, session), notice: recovery.notice };
  }
  if (session.view === "results" && session.categoryId &&
      !(await getBuyerCategory(executor, session.storeId, { categoryId: session.categoryId, locale: session.locale }))) {
    return { ...recovery, patch: { ...recovery.patch, categoryId: null, cursorStack: [] } };
  }
  if (session.view === "orders" && session.lastOrderId &&
      !(await getBuyerOrder(executor, actorOf(session), session.lastOrderId))) {
    return { ...recovery, patch: { ...recovery.patch, lastOrderId: null } };
  }
  return recovery;
}

function resultsPatch(
  session: ChannelBuyerSession,
  overrides: Partial<SessionPatch> = {},
): SessionPatch {
  return patchOf(session, {
    view: "results",
    productId: null,
    productPhotoIndex: 0,
    inputState: "none",
    pendingProductId: null,
    checkoutStep: null,
    checkoutQuoteId: null,
    checkoutInputUpdateId: null,
    ...NO_PAYMENT,
    ordersCursorStack: [],
    navigationRevision: session.navigationRevision + 1,
    ...overrides,
  });
}

function cartPatch(session: ChannelBuyerSession): SessionPatch {
  return patchOf(session, {
    view: "cart",
    cartPage: session.view === "cart" ? session.cartPage : 0,
    cartEditor: null,
    inputState: "none",
    pendingProductId: null,
    checkoutStep: null,
    checkoutQuoteId: null,
    checkoutInputUpdateId: null,
    ...NO_PAYMENT,
    ordersCursorStack: [],
    navigationRevision: session.navigationRevision + 1,
  });
}

async function resumeShopping(executor: Executor, session: ChannelBuyerSession): Promise<RouteResult> {
  const category = session.categoryId
    ? await getBuyerCategory(executor, session.storeId, {
        locale: session.locale,
        categoryId: session.categoryId,
      })
    : null;
  const missingCategory = session.categoryId !== null && category === null;
  const patch = resultsPatch(session, missingCategory ? { categoryId: null, cursorStack: [] } : {});
  if (session.productId) {
    const product = await getBuyerProduct(executor, session.storeId, {
      locale: session.locale,
      productId: session.productId,
    });
    if (product) return {
      patch: { ...patch, view: "product", productId: product.id, productPhotoIndex: session.productPhotoIndex },
      notice: "none",
    };
  }

  if (patch.cursorStack.length > 0) {
    const page = await getBuyerCatalog(executor, session.storeId, {
      categoryId: patch.categoryId,
      locale: session.locale,
      query: patch.searchQuery,
      offersOnly: patch.offersOnly,
      cursor: patch.cursorStack.at(-1),
      limit: CHANNEL_PAGE_LIMIT,
    });
    if (page.items.length === 0) patch.cursorStack = [];
  }
  return { patch, notice: session.productId ? "product_unavailable" : "none" };
}

function checkoutPatch(
  session: ChannelBuyerSession,
  step: CheckoutStepValue,
  quoteId: string | null,
): SessionPatch {
  const inputState: SessionPatch["inputState"] =
    step === "name" || step === "phone" || step === "address" || step === "zone" ? "checkout" : "none";
  return patchOf(session, {
    view: "checkout",
    inputState,
    pendingProductId: null,
    checkoutStep: step,
    checkoutQuoteId: quoteId,
    checkoutZoneQuery: null,
    checkoutInputUpdateId: null,
    ...NO_PAYMENT,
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
    ...NO_PAYMENT,
    lastOrderId: null,
    ordersCursorStack: cursorStack,
    navigationRevision: session.navigationRevision + 1,
  });
}

function confirmedPatch(
  session: ChannelBuyerSession,
  orderId: string,
  paymentMethod: "cod" | "manual_wallet",
): SessionPatch {
  return patchOf(session, {
    view: "home",
    offersOnly: false,
    categoryId: null,
    searchQuery: null,
    cursorStack: [],
    productId: null,
    productPhotoIndex: 0,
    inputState: "none",
    pendingProductId: null,
    checkoutStep: null,
    checkoutQuoteId: null,
    checkoutInputUpdateId: null,
    paymentOrderId: paymentMethod === "manual_wallet" ? orderId : null,
    paymentStep: paymentMethod === "manual_wallet" ? "sender_phone" : null,
    paymentInputUpdateId: null,
    lastOrderId: orderId,
    ordersCursorStack: [],
    navigationRevision: session.navigationRevision + 1,
  });
}

function paymentFailure(error: unknown): RouteResult | null {
  if (!(error instanceof AppError)) return null;
  if (error.code === "payment_already_submitted") {
    return { patch: {}, notice: "payment_already_submitted" };
  }
  if (error.code === "payment_already_verified") {
    return { patch: {}, notice: "payment_already_verified" };
  }
  if (error.code === "payment_sender_phone_required") {
    return { patch: {}, notice: "payment_sender_phone_required" };
  }
  if (error.code === "payment_evidence_duplicate") {
    return { patch: {}, notice: "payment_already_submitted" };
  }
  if (
    error.code === "payment_method_unavailable" ||
    error.code === "payment_not_allowed" ||
    error.code === "not_found"
  ) {
    return { patch: { ...NO_PAYMENT }, notice: "payment_unavailable" };
  }
  return null;
}

const CART_FIELDS: Record<"name" | "phone" | "address", "customerName" | "customerPhone" | "addressText"> = {
  name: "customerName",
  phone: "customerPhone",
  address: "addressText",
};

function checkoutFailure(error: unknown, session: ChannelBuyerSession): RouteResult | null {
  if (!(error instanceof AppError)) return null;
  if (error.code === "checkout_stale") {
    return { patch: cartPatch(session), notice: "checkout_stale" };
  }
  if (error.code === "store_orders_paused") {
    return { patch: cartPatch(session), notice: "store_orders_paused" };
  }
  if (error.code === "quantity_limit_exceeded") {
    return { patch: cartPatch(session), notice: "checkout_quantity_limit" };
  }
  if (error.code === "out_of_stock") {
    return { patch: cartPatch(session), notice: "checkout_out_of_stock" };
  }
  if (
    error.code === "cart_empty" ||
    error.code === "cart_unavailable" ||
    error.code === "checkout_incomplete" ||
    error.code === "checkout_field_unavailable" ||
    error.code === "other_area_fee_missing" ||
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
  if (error.code === "payment_method_unavailable") {
    return { patch: checkoutPatch(session, "payment", null), notice: "checkout_payment_unavailable" };
  }
  if (error.code === "pickup_payment_unavailable") {
    return { patch: cartPatch(session), notice: "checkout_pickup_payment_unavailable" };
  }
  return null;
}

async function canChooseDeliveryArea(executor: Executor, storeId: string): Promise<boolean> {
  if (!isStagingOptionalDeliveryAreaEnabled()) {
    return !(await getPublicStorefront(executor, storeId)).telegramDefaultZoneId;
  }
  const { policy } = await loadCheckoutPolicy(executor, storeId);
  return policy.delivery.zoneSelection === "buyer_selection";
}

async function reviewResult(
  executor: Executor,
  session: ChannelBuyerSession,
  actor: BuyerActor,
  now: Date,
): Promise<RouteResult> {
  try {
    const quote = await prepareCheckoutQuoteTx(executor, actor, { now });
    return {
      patch: checkoutPatch(session, "review", quote.id),
      notice: "none",
    };
  } catch (error) {
    if (error instanceof AppError && error.code === "zone_unavailable") {
      const canChoose = await canChooseDeliveryArea(executor, actor.storeId);
      return {
        patch: canChoose ? checkoutPatch(session, "zone", null) : cartPatch(session),
        notice: "checkout_unavailable",
      };
    }
    const failure = checkoutFailure(error, session);
    if (failure) return failure;
    throw error;
  }
}

async function advanceCheckout(
  executor: Executor,
  session: ChannelBuyerSession,
  actor: BuyerActor,
  now: Date,
): Promise<RouteResult> {
  const { store, policy } = await loadCheckoutPolicy(executor, actor.storeId);
  let permit;
  try {
    permit = await checkoutIntake(executor, actor, actor, store);
  } catch (error) {
    const failure = checkoutFailure(error, session);
    if (failure) return failure;
    throw error;
  }
  if (policy.delivery.zoneSelection === "unavailable") {
    return { patch: cartPatch(session), notice: "checkout_unavailable" };
  }
  const cart = await getBuyerCart(executor, actor);
  if (!cart.cart || !cart.items.length) return { patch: cartPatch(session), notice: "checkout_unavailable" };
  if (permit) {
    if (!policy.payments.availableMethods.includes("cod")) return { patch: cartPatch(session), notice: "checkout_payment_unavailable" };
    try { assertControlledItems(permit, cart.items); } catch (error) {
      const failure = checkoutFailure(error, session); if (failure) return failure; throw error;
    }
  }
  if (cart.items.some((item) => !item.saleEnabled || !item.categoryEnabled || item.productStatus !== "published")) {
    return { patch: cartPatch(session), notice: "checkout_unavailable" };
  }
  const shortages = await getCartStockShortages(executor, actor.storeId, cart.items, {
    trackingEnabled: policy.inventory.trackingEnabled,
  });
  if (shortages.size > 0) return { patch: cartPatch(session), notice: "checkout_out_of_stock" };
  if (quantityLimitExceeded(cart.items, policy)) {
    return { patch: cartPatch(session), notice: "checkout_quantity_limit" };
  }
  if (policy.payments.availableMethods.length === 0) {
    if (policy.fulfillment.method === "pickup") {
      return {
        patch: cartPatch(session),
        notice: "checkout_pickup_payment_unavailable",
      };
    }
    return {
      patch: checkoutPatch(session, "payment", null),
      notice: "checkout_payment_unavailable",
    };
  }
  // R01: an Other-area selection is only valid while the merchant still
  // offers buyer-selection shipping with a configured fee. Transitions to
  // pickup, store-default pricing or removed coverage must never strand the
  // buyer with an invalid selection; normalize it and re-derive the step.
  if (
    cart.cart.otherAreaSelected &&
    (policy.delivery.mode !== "shipping" ||
      policy.delivery.zoneSelection !== "buyer_selection" ||
      policy.delivery.otherArea.feeMinor === null)
  ) {
    await clearCartOtherAreaTx(executor, actor, { now });
    if (policy.delivery.mode === "shipping" && policy.delivery.zoneSelection === "buyer_selection") {
      // Removed coverage: back to the delivery-zone chooser; cart items and
      // the still-valid customer details stay in the cart.
      return {
        patch: checkoutPatch(session, "zone", null),
        notice: "checkout_other_area_unavailable",
      };
    }
    // Pickup or store-default pricing continues with the flag cleared below.
  }
  const zoneId = policy.delivery.mode === "shipping" ? policy.delivery.defaultZoneId : null;
  if (zoneId && cart.cart.zoneId !== zoneId) {
    try {
      await setCartZoneTx(executor, actor, { zoneId, now });
    } catch (error) {
      const failure = checkoutFailure(error, session);
      if (failure) return failure;
      throw error;
    }
  }
  const regionalZones = !zoneId && cart.cart.zoneId
    ? await listEnabledShippingZones(executor, actor.storeId)
    : [];
  const currentZoneId = zoneId ?? regionalZones.find((zone) => zone.id === cart.cart?.zoneId)?.id ?? null;
  const step = nextCheckoutStep({ ...cart.cart, zoneId: currentZoneId }, policy, {
    shippingZoneFirst: true,
  });
  if (step === "review") return reviewResult(executor, session, actor, now);
  return {
    patch: checkoutPatch(session, step, null),
    notice: "none",
  };
}

export async function routeCallback(
  executor: Executor,
  input: {
    storeId: string;
    locale: "ar" | "en";
    session: ChannelBuyerSession;
    checkoutActor?: BuyerActor;
    callback: ChannelCallback;
    messageId: number;
    widgetEnabled: boolean;
    now?: Date;
  },
): Promise<RouteResult> {
  const { session, callback } = input;
  const actor = actorOf(session, input.checkoutActor);
  const now = input.now ?? new Date();

  if (callback.action === "confirm_cod") {
    if (session.view !== "checkout" || session.checkoutStep !== "review" ||
        callback.revision !== session.navigationRevision || input.messageId !== session.activeMessageId) {
      const existing = await loadOrderByCheckoutKey(executor, actor, callback.key);
      if (existing && (controlledCodRequested(actor.storeId) || await isControlledOrder(executor, actor.storeId, existing.id))) {
        try { await confirmCheckoutTx(executor, actor, { checkoutKey: callback.key, expectedVersion: callback.version, now }); }
        catch (error) {
          const failure = checkoutFailure(error, session); if (failure) return failure; throw error;
        }
      }
      return { patch: {}, notice: existing ? "order_confirmed" : "stale_menu" };
    }
    try {
      const confirmed = await confirmCheckoutTx(executor, actor, {
        checkoutKey: callback.key,
        expectedVersion: callback.version,
        now,
      });
      return {
        patch: confirmedPatch(session, confirmed.order.id, confirmed.order.paymentMethod),
        notice: "order_confirmed",
      };
    } catch (error) {
      if (error instanceof AppError && error.code === "checkout_stale") {
        const fresh = await advanceCheckout(executor, session, actor, now);
        return { ...fresh, notice: fresh.notice === "none" ? "checkout_stale" : fresh.notice };
      }
      const failure = checkoutFailure(error, session);
      if (failure) return failure;
      throw error;
    }
  }

  if (callback.action === "pay_start") {
    try {
      const opened = await openManualPaymentAttemptTx(executor, actor, {
        orderId: callback.id,
        now,
      });
      const step = opened.attempt.senderPhone ? "proof" : "sender_phone";
      return {
        patch: patchOf(session, {
          paymentOrderId: opened.order.id,
          paymentStep: step,
          paymentInputUpdateId: null,
          navigationRevision: session.navigationRevision + 1,
        }),
        notice: step === "sender_phone" ? "payment_instructions" : "payment_proof_prompt",
        paymentOrderId: opened.order.id,
      };
    } catch (error) {
      const failure = paymentFailure(error);
      if (failure) return failure;
      throw error;
    }
  }
  if (callback.action === "receipt_order" || callback.action === "order_detail") {
    if (callback.action === "order_detail" &&
        (session.view !== "orders" || input.messageId !== session.activeMessageId ||
          callback.revision !== session.navigationRevision)) {
      return { patch: {}, notice: "stale_menu" };
    }
    const order = await getBuyerOrder(executor, actor, callback.id);
    if (!order) return { patch: {}, notice: "stale_menu" };
    return {
      patch: {
        ...ordersPatch(session, callback.action === "order_detail" ? ordersCursorStackOf(session) : []),
        lastOrderId: order.id,
      },
      notice: "none",
    };
  }
  if (callback.action === "receipt_home") {
    return { patch: homePatch(session), notice: "none" };
  }
  if (callback.action === "receipt_orders") {
    return { patch: ordersPatch(session, []), notice: "none" };
  }

  if (callback.revision !== session.navigationRevision || input.messageId !== session.activeMessageId) {
    return { patch: {}, notice: "stale_menu" };
  }
  const nextRevision = session.navigationRevision + 1;

  switch (callback.action) {
    case "home":
      return { patch: homePatch(session), notice: "none" };
    case "categories":
      return { patch: { ...homePatch(session), view: "categories" }, notice: "none" };
    case "languages":
      if (session.view === "languages") return { patch: {}, notice: "none" };
      return { patch: { view: "languages", languageReturnView: session.view, navigationRevision: nextRevision }, notice: "none" };
    case "offers":
    case "browse":
      return {
        patch: resultsPatch(session, {
          offersOnly: callback.action === "offers",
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
          ...(session.view === "languages" ? { view: session.languageReturnView ?? "home", languageReturnView: null } : {}),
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
          offersOnly: false,
          categoryId: category.id,
          searchQuery: null,
          cursorStack: [],
        }),
        notice: "none",
      };
    }
    case "product_details":
    case "product_compact":
    case "gallery": {
      if (session.view !== "product" || !session.productId || input.messageId !== session.activeMessageId) {
        return { patch: {}, notice: "stale_menu" };
      }
      if (callback.action !== "gallery") {
        return { patch: { navigationRevision: nextRevision }, notice: callback.action === "product_details" ? "product_details" : "none" };
      }
      const product = await getBuyerProduct(executor, input.storeId, { locale: input.locale, productId: session.productId });
      if (!product || callback.index >= product.imageMediaIds.length) return { patch: {}, notice: "stale_menu" };
      return { patch: { productPhotoIndex: callback.index, navigationRevision: nextRevision }, notice: "none" };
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
          productPhotoIndex: 0,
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
      if (session.view === "categories") {
        const stack = cursorStackOf(session);
        const next = await listBuyerCategories(executor, input.storeId, {
          locale: session.locale, limit: 1, offset: (stack.length + 1) * CATEGORY_PAGE_SIZE,
        });
        if (!next.length || stack.length >= 19) return { patch: {}, notice: "stale_menu" };
        return { patch: { cursorStack: [...stack, "category-page"], navigationRevision: nextRevision }, notice: "none" };
      }
      if (session.view !== "results") return { patch: {}, notice: "stale_menu" };
      const stack = cursorStackOf(session);
      const page = await getBuyerCatalog(executor, input.storeId, {
        locale: input.locale,
        categoryId: session.categoryId,
        query: session.searchQuery,
        offersOnly: session.offersOnly,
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
      if (session.view === "categories") {
        return { patch: { cursorStack: cursorStackOf(session).slice(0, -1), navigationRevision: nextRevision }, notice: "none" };
      }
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
      if (session.view === "languages") {
        return { patch: { view: session.languageReturnView ?? "home", languageReturnView: null, navigationRevision: nextRevision }, notice: "none" };
      }
      if (session.view === "product") {
        return resumeShopping(executor, { ...session, productId: null });
      }
      if (session.view === "cart") return resumeShopping(executor, session);
      if (session.view === "results" && session.categoryId) {
        const settings = await getPublicStorefront(executor, input.storeId);
        if (settings.categoryLayout === "grouped" && !settings.hiddenStorefrontEntries.includes("categories")) {
          return { patch: { ...homePatch(session), view: "categories" }, notice: "none" };
        }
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
      if (session.view !== "product" || session.productId !== callback.id || input.messageId !== session.activeMessageId) {
        return { patch: {}, notice: "stale_menu" };
      }
      const product = await getBuyerProduct(executor, input.storeId, { locale: input.locale, productId: callback.id });
      if (!product) return { patch: homePatch(session), notice: "product_unavailable" };
      if (product.availableQuantity < 1) {
        return { patch: { navigationRevision: nextRevision }, notice: "quantity_stale" };
      }
      try {
        await addProductToCartTx(executor, actor, { productId: callback.id });
        return { patch: { navigationRevision: nextRevision }, notice: "none" };
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
    }
    case "resume":
      return session.view === "cart"
        ? resumeShopping(executor, session)
        : { patch: {}, notice: "stale_menu" };
    case "cart":
      return { patch: cartPatch(session), notice: "none" };
    case "cart_edit":
    case "cart_edit_list":
    case "cart_done": {
      if (session.view !== "cart") return { patch: {}, notice: "stale_menu" };
      return {
        patch: {
          cartEditor: callback.action === "cart_done" ? null : { skuId: null },
          navigationRevision: nextRevision,
        },
        notice: "none",
      };
    }
    case "cart_select": {
      if (session.view !== "cart" || !session.cartEditor) return { patch: {}, notice: "stale_menu" };
      const cart = await getBuyerCart(executor, actor);
      if (!cart.items.some(({ skuId }) => skuId === callback.id)) return { patch: {}, notice: "stale_menu" };
      return { patch: { cartEditor: { skuId: callback.id }, navigationRevision: nextRevision }, notice: "none" };
    }
    case "cart_next":
    case "cart_previous": {
      if (session.view !== "cart" || input.messageId !== session.activeMessageId) {
        return { patch: {}, notice: "stale_menu" };
      }
      const cart = await getBuyerCart(executor, actor);
      const lastPage = Math.max(0, Math.ceil(cart.items.length / CART_PAGE_SIZE) - 1);
      const page = Math.min(session.cartPage, lastPage);
      const target = page + (callback.action === "cart_next" ? 1 : -1);
      if (target < 0 || target > lastPage) return { patch: {}, notice: "stale_menu" };
      return {
        patch: { cartPage: target, cartEditor: session.cartEditor && { skuId: null }, navigationRevision: nextRevision },
        notice: "none",
      };
    }
    case "quantity":
      if (session.view !== "product" || !session.productId || !input.widgetEnabled) {
        return { patch: {}, notice: "stale_menu" };
      }
      return { patch: { view: "quantity", navigationRevision: nextRevision }, notice: "none" };
    case "quantity_back":
      if (session.view !== "quantity") return { patch: {}, notice: "stale_menu" };
      return { patch: { view: "product", navigationRevision: nextRevision }, notice: "none" };
    case "qty": {
      if (session.view === "cart") {
        if (session.cartEditor && session.cartEditor.skuId !== callback.id) return { patch: {}, notice: "stale_menu" };
        const cart = await getBuyerCart(executor, actor);
        const item = cart.items.find(({ skuId }) => skuId === callback.id);
        if (!item) return { patch: {}, notice: "stale_menu" };
        if (callback.quantity > item.quantity) {
          const { policy } = await loadCheckoutPolicy(executor, session.storeId);
          const shortages = await getCartStockShortages(
            executor,
            session.storeId,
            [{ ...item, quantity: callback.quantity }],
            { trackingEnabled: policy.inventory.trackingEnabled },
          );
          if (shortages.size) return { patch: { navigationRevision: nextRevision }, notice: "checkout_out_of_stock" };
        }
      } else {
        if (session.view !== "product" || !session.productId || input.messageId !== session.activeMessageId) {
          return { patch: {}, notice: "stale_menu" };
        }
        const product = await getBuyerProduct(executor, session.storeId, {
          locale: session.locale,
          productId: session.productId,
        });
        if (product?.skuId !== callback.id) return { patch: {}, notice: "stale_menu" };
        if (
          callback.quantity > product.availableQuantity &&
          callback.quantity >= (await getCartItemQuantity(executor, actor, callback.id))
        ) {
          return { patch: { navigationRevision: nextRevision }, notice: "quantity_stale" };
        }
      }
      try {
        await setCartItemQuantityTx(executor, actor, {
          skuId: callback.id,
          quantity: callback.quantity,
        });
        return {
          patch: {
            navigationRevision: nextRevision,
            ...(session.view === "cart" && session.cartEditor && callback.quantity === 0
              ? { cartEditor: { skuId: null } } : {}),
          },
          notice: "none",
        };
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
    }
    case "remove_item": {
      if (session.view !== "cart" || (session.cartEditor && session.cartEditor.skuId !== callback.id)) {
        return { patch: {}, notice: "stale_menu" };
      }
      try {
        await setCartItemQuantityTx(executor, actor, {
          skuId: callback.id,
          quantity: 0,
        });
        return {
          patch: { navigationRevision: nextRevision, cartEditor: session.cartEditor && { skuId: null } },
          notice: "none",
        };
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
    }
    case "checkout_start": {
      const canContinue = session.view === "cart" || session.view === "checkout";
      if (!canContinue || input.messageId !== session.activeMessageId) return { patch: {}, notice: "stale_menu" };
      return advanceCheckout(executor, session, actor, now);
    }
    case "checkout_edit": {
      if (session.view !== "checkout") return { patch: {}, notice: "stale_menu" };
      const { policy } = await loadCheckoutPolicy(executor, actor.storeId);
      if (
        (callback.field === "zone" && policy.delivery.mode !== "shipping") ||
        (callback.field === "address" && policy.delivery.address === "hidden") ||
        (callback.field === "name" && policy.customer.name === "hidden") ||
        (callback.field === "phone" && policy.customer.phone === "hidden") ||
        (callback.field === "payment" && policy.payments.availableMethods.length < 2) ||
        (callback.field === "zone" && policy.delivery.zoneSelection !== "buyer_selection")
      ) {
        return advanceCheckout(executor, session, actor, now);
      }
      const step = callback.field;
      return {
        patch: checkoutPatch(session, step, null),
        notice: "none",
      };
    }
    case "checkout_skip": {
      if (session.view !== "checkout" || session.checkoutStep !== callback.field) {
        return { patch: {}, notice: "stale_menu" };
      }
      try {
        await skipCartFieldTx(executor, actor, {
          field: callback.field === "name" ? "customerName" : "customerPhone",
          now,
        });
      } catch (error) {
        if (error instanceof AppError && error.code === "checkout_field_unavailable") {
          return advanceCheckout(executor, session, actor, now);
        }
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
      return advanceCheckout(executor, session, actor, now);
    }
    case "payment_method": {
      if (controlledCodRequested(actor.storeId) && callback.method !== "cod") return { patch: cartPatch(session), notice: "checkout_payment_unavailable" };
      if (session.view !== "checkout" || session.checkoutStep !== "payment") {
        return { patch: {}, notice: "stale_menu" };
      }
      try {
        await setCartPaymentMethodTx(executor, actor, {
          paymentMethod: callback.method,
          now,
        });
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
      return advanceCheckout(executor, session, actor, now);
    }
    case "zone": {
      if (session.view !== "checkout" || session.checkoutStep !== "zone") {
        return { patch: {}, notice: "stale_menu" };
      }
      if (!(await canChooseDeliveryArea(executor, input.storeId))) {
        return advanceCheckout(executor, session, actor, now);
      }
      try {
        await setCartZoneTx(executor, actor, { zoneId: callback.id, clearAddress: true, now });
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
      return advanceCheckout(executor, session, actor, now);
    }
    case "zone_other": {
      if (session.view !== "checkout" || session.checkoutStep !== "zone") {
        return { patch: {}, notice: "stale_menu" };
      }
      if (!(await canChooseDeliveryArea(executor, input.storeId))) {
        return advanceCheckout(executor, session, actor, now);
      }
      try {
        await setCartOtherAreaTx(executor, actor, { clearAddress: true, now });
      } catch (error) {
        const failure = checkoutFailure(error, session);
        if (failure) return failure;
        throw error;
      }
      return advanceCheckout(executor, session, actor, now);
    }
    case "zone_other_unavailable": {
      // R02 case 3: no configured fee and conversations are disabled. The
      // buyer sees a localized explanation and keeps the zone chooser; no
      // address is requested and nothing payable is created.
      if (session.view !== "checkout" || session.checkoutStep !== "zone") {
        return { patch: {}, notice: "stale_menu" };
      }
      if (isStagingOptionalDeliveryAreaEnabled() && !(await canChooseDeliveryArea(executor, input.storeId))) {
        return advanceCheckout(executor, session, actor, now);
      }
      return {
        patch: checkoutPatch(session, "zone", null),
        notice: "checkout_other_area_unavailable",
      };
    }
    case "orders":
      return { patch: ordersPatch(session, session.view === "orders" ? ordersCursorStackOf(session) : []), notice: "none" };
    case "orders_next": {
      if (session.view !== "orders" || session.lastOrderId) return { patch: {}, notice: "stale_menu" };
      const stack = ordersCursorStackOf(session);
      const page = await listBuyerOrders(executor, actor, { limit: ORDERS_PAGE_SIZE, cursor: stack.at(-1) });
      if (!page.nextCursor) {
        return { patch: patchOf(session, { navigationRevision: nextRevision }), notice: "none" };
      }
      return {
        patch: ordersPatch(session, [...stack, page.nextCursor]),
        notice: "none",
      };
    }
    case "orders_previous": {
      if (session.view !== "orders" || session.lastOrderId) return { patch: {}, notice: "stale_menu" };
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

export function routeCallbackData(value: unknown): ChannelCallback | null {
  return decodeChannelCallback(value);
}

export async function routeText(
  executor: Executor,
  input: {
    storeId: string;
    checkoutActor?: BuyerActor;
    updateId: number;
    buyer: Pick<ChannelBuyer, "id" | "connectionId" | "username">;
    session: ChannelBuyerSession;
    text: string;
    now: Date;
  },
): Promise<RouteResult> {
  const { session, text } = input;
  const actor = actorOf(session, input.checkoutActor);

  if (isCommand(text)) {
    const classic = /^\/(simple|cart|product|orders|checkout)(?:@[A-Za-z0-9_]+)?\s*$/.exec(text.trim())?.[1]
      ?? (/^\/start(?:@[A-Za-z0-9_]+)?\s+classic\s*$/.test(text.trim()) ? "simple" : undefined);
    if (classic) {
      const patch: Partial<SessionPatch> = {
        simpleView: true,
        navigationRevision: session.navigationRevision + 1,
        view: session.view === "quantity" ? "product" : session.view,
      };
      if (classic === "cart" || classic === "orders") patch.view = classic;
      if (classic === "cart" || classic === "simple") patch.cartEditor = null;
      if (classic === "product" && session.productId) {
        const product = await getBuyerProduct(executor, session.storeId, {
          productId: session.productId, locale: session.locale,
        });
        if (product) patch.view = "product";
      }
      if (classic === "checkout" && session.checkoutStep) patch.view = "checkout";
      return { patch, notice: "classic_recovery" };
    }
    const productId = /^\/start(?:@[A-Za-z0-9_]+)?\s+p_(\S*)\s*$/i.exec(text.trim())?.[1];
    if (productId !== undefined) {
      if (!isUuid(productId)) return { patch: homePatch(session), notice: "product_unavailable" };
      const product = await getBuyerProduct(executor, input.storeId, { locale: session.locale, productId });
      if (!product) return { patch: homePatch(session), notice: "product_unavailable" };
      return { patch: { ...resultsPatch(session), view: "product", productId: product.id }, notice: "none" };
    }
    if (/^\/rich(?:@[A-Za-z0-9_]+)?\s*$/.test(text.trim())) {
      return { patch: { simpleView: false, navigationRevision: session.navigationRevision + 1 }, notice: "none" };
    }
    if (/^\/menu(?:@[A-Za-z0-9_]+)?\s*$/.test(text.trim())) {
      return { patch: { ...homePatch(session), simpleView: true }, notice: "none" };
    }
    const start = parseStartCommand(text);
    if (start) return { patch: homePatch(session), notice: "none" };
    if (/^\/home(?:@[A-Za-z0-9_]+)?\s*$/.test(text.trim())) {
      return { patch: homePatch(session), notice: "none" };
    }
    if (/^\/browse(?:@[A-Za-z0-9_]+)?\s*$/.test(text.trim())) {
      return {
        patch: resultsPatch(session, {
          offersOnly: false,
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

  if (session.paymentOrderId && session.paymentStep) {
    if (session.paymentInputUpdateId === input.updateId) {
      return { patch: {}, notice: "none" };
    }
    if (session.paymentStep === "sender_phone") {
      try {
        const opened = await recordPaymentSenderPhoneTx(executor, actor, {
          orderId: session.paymentOrderId,
          senderPhone: text,
          now: input.now,
        });
        return {
          patch: {
            paymentOrderId: opened.order.id,
            paymentStep: "proof",
            paymentInputUpdateId: input.updateId,
          },
          notice: "payment_proof_prompt",
          paymentOrderId: opened.order.id,
        };
      } catch (error) {
        if (error instanceof AppError && error.code === "invalid_input") {
          return { patch: {}, notice: "payment_sender_phone_invalid" };
        }
        const failure = paymentFailure(error);
        if (failure) return failure;
        throw error;
      }
    }
    try {
      const submitted = await submitManualPaymentEvidenceTx(executor, actor, {
        orderId: session.paymentOrderId,
        submissionKey: `t:${input.buyer.id}:${input.updateId}`,
        evidence: { kind: "reference", reference: text },
        now: input.now,
      });
      return {
        patch: {
          ...NO_PAYMENT,
          paymentInputUpdateId: input.updateId,
          navigationRevision: session.navigationRevision + 1,
        },
        notice: "payment_evidence_submitted",
        paymentOrderId: submitted.order.id,
        paymentEvidenceId: submitted.evidence.id,
      };
    } catch (error) {
      if (error instanceof AppError && error.code === "invalid_input") {
        return { patch: {}, notice: "payment_proof_invalid" };
      }
      const failure = paymentFailure(error);
      if (failure) return failure;
      throw error;
    }
  }

  if (session.view === "checkout" && (session.inputState === "checkout" || session.checkoutStep === "zone")) {
    if (session.checkoutInputUpdateId === input.updateId) {
      return { patch: {}, notice: "none" };
    }
    const step = session.checkoutStep;
    if (step === "zone") {
      const canChoose = await canChooseDeliveryArea(executor, actor.storeId);
      const result = !canChoose
        ? await advanceCheckout(executor, session, actor, input.now)
        : {
            patch: { ...checkoutPatch(session, "zone", null), checkoutZoneQuery: text.trim().slice(0, 80) },
            notice: "none" as const,
          };
      return { ...result, patch: { ...result.patch, checkoutInputUpdateId: input.updateId } };
    }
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
        return {
          patch: { navigationRevision: session.navigationRevision + 1, checkoutInputUpdateId: input.updateId },
          notice: "checkout_invalid",
        };
      }
      if (error instanceof AppError && error.code === "checkout_field_unavailable") {
        const next = await advanceCheckout(executor, session, actor, input.now);
        return { ...next, patch: { ...next.patch, checkoutInputUpdateId: input.updateId } };
      }
      const failure = checkoutFailure(error, session);
      if (!failure) throw error;
      return { ...failure, patch: { ...failure.patch, checkoutInputUpdateId: input.updateId } };
    }
    const next = await advanceCheckout(executor, session, actor, input.now);
    return { ...next, patch: { ...next.patch, checkoutInputUpdateId: input.updateId } };
  }

  if (session.inputState === "search") {
    try {
      const query = assertBuyerSearchQuery(text);
      return {
        patch: resultsPatch(session, {
          categoryId: null,
          offersOnly: false,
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
        connectionId: input.buyer.connectionId,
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
  if (session.paymentOrderId && session.paymentStep === "proof") {
    return {
      patch: {},
      notice: "payment_proof_media",
      paymentOrderId: session.paymentOrderId,
    };
  }
  if (session.paymentOrderId && session.paymentStep === "sender_phone") {
    return {
      patch: {},
      notice: "payment_sender_phone_required",
      paymentOrderId: session.paymentOrderId,
    };
  }
  if (session.inputState === "search") return { patch: {}, notice: "search_prompt" };
  if (session.inputState === "ask_seller") return { patch: {}, notice: "seller_prompt" };
  if (session.view === "checkout" && session.inputState === "checkout") return { patch: {}, notice: "checkout_invalid" };
  return { patch: {}, notice: "invalid_input" };
}
