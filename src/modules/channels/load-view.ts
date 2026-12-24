import { controlledCodRequested, isControlledQuote } from "../controlled-cod";
import { visibleControlledReview } from "./controlled-cod-witness";
import { displaySnapshotName, quoteNameSnapshot } from "@/shared/product-name-snapshot";
import { isStagingOptionalDeliveryAreaEnabled } from "@/shared/staging-delivery";
import type { Executor } from "@/db/types";
import type { ChannelBuyerSession } from "@/db/schema";
import { resolveStorefrontLabels, storefrontLabelRegistry } from "@/shared/storefront-labels";
import type { PublicStorefront } from "../stores";
import { listEnabledShippingZones } from "../stores";
import {
  getBuyerCatalog,
  getBuyerCategory,
  getBuyerProduct,
  listBuyerCategories,
} from "../catalog";
import {
  getBuyerCart,
  getBuyerOrder,
  getCartStockAvailability,
  getQuoteForBuyer,
  listBuyerOrders,
  effectiveCheckoutFields,
  isDeliveryZoneAllowed,
  isQuoteCurrent,
  loadCheckoutPolicy,
  nextCheckoutStep,
  pickupWalletMatchesQuote,
  policyFromSalesSettings,
  quantityLimitExceeded,
  quoteLines,
  type BuyerCart,
} from "../checkout";
import { getCheckoutPaymentOptions } from "../payments";
import type { ChannelView } from "./view-models";
import { CATEGORY_PAGE_SIZE, CHANNEL_PAGE_LIMIT, ORDERS_PAGE_SIZE } from "./notices";
import { cursorStackOf, ordersCursorStackOf } from "./buyer-session";
import { channelBotCopy } from "./copy";
import { matchShippingZones, SHIPPING_ZONE_BUTTON_LIMIT } from "./shipping-zone-search";

export type LoadedChannelView = {
  view: ChannelView;
  unavailableProduct: boolean;
};

function countCartUnits(cart: BuyerCart): number {
  return cart.items.reduce((count, item) => count + item.quantity, 0);
}

function cartItems(cart: BuyerCart, locale: "ar" | "en") {
  return cart.items.map((item) => ({
    skuId: item.skuId,
    productId: item.productId,
    name: displaySnapshotName(item.productName, locale),
    unitPriceMinor: item.unitPriceMinor,
    quantity: item.quantity,
    lineTotalMinor: item.lineTotalMinor,
  }));
}

async function checkoutViewPolicy(executor: Executor, storefront: PublicStorefront) {
  if (isStagingOptionalDeliveryAreaEnabled()) {
    const { store, policy, wallet } = await loadCheckoutPolicy(executor, storefront.id);
    return { policy, wallet, orderIntakeRevision: store.orderIntakeEnabled ? store.orderIntakeRevision : null };
  }
  const { methods, wallet } = await getCheckoutPaymentOptions(executor, storefront.id);
  return { policy: policyFromSalesSettings(storefront, methods, wallet), wallet, orderIntakeRevision: undefined };
}

export async function loadChannelView(
  executor: Executor,
  storefront: PublicStorefront,
  session: ChannelBuyerSession,
  contactUsername?: string | null,
  presentationWitness?: { storeId: string; buyerId: string; connectionId: string; providerBotId: string; privateTelegramId: string },
): Promise<LoadedChannelView> {
  const copy = channelBotCopy[session.locale];
  const labels = resolveStorefrontLabels(storefront.storefrontLabelOverrides, session.locale);
  const actor = { buyerId: session.buyerId, storeId: storefront.id };
  if (session.view === "languages") return { view: { kind: "languages" }, unavailableProduct: false };
  if (session.view === "categories") {
    const page = cursorStackOf(session).length;
    const [categories, cart] = await Promise.all([
      listBuyerCategories(executor, storefront.id, {
        locale: session.locale, limit: CATEGORY_PAGE_SIZE + 1, offset: page * CATEGORY_PAGE_SIZE,
      }),
      getBuyerCart(executor, actor),
    ]);
    return {
      view: {
        kind: "categories", categories: categories.slice(0, CATEGORY_PAGE_SIZE), cartCount: countCartUnits(cart),
        hasPrevious: page > 0, hasNext: categories.length > CATEGORY_PAGE_SIZE,
      },
      unavailableProduct: false,
    };
  }
  const requestedProduct = session.view === "product" || session.view === "quantity";

  if (requestedProduct && session.productId) {
    const product = await getBuyerProduct(executor, storefront.id, {
      locale: session.locale,
      productId: session.productId,
    });
    if (product) {
      const cart = await getBuyerCart(executor, actor);
      const quantity = cart.items.find((item) => item.skuId === product.skuId)?.quantity ?? 0;
      return {
        view: { kind: "product", product, photoIndex: session.productPhotoIndex, imageMediaIds: product.imageMediaIds, cartQuantity: quantity, selectingQuantity: session.view === "quantity", cartCount: countCartUnits(cart), maxUnitsPerSku: storefront.quantitySelectionEnabled ? undefined : 1 },
        unavailableProduct: false,
      };
    }
  }

  if (session.view === "results") {
    const stack = cursorStackOf(session);
    const [page, cart] = await Promise.all([
      getBuyerCatalog(executor, storefront.id, {
        locale: session.locale,
        categoryId: session.categoryId,
        query: session.searchQuery,
        offersOnly: session.offersOnly,
        cursor: stack.at(-1),
        limit: CHANNEL_PAGE_LIMIT,
      }),
      getBuyerCart(executor, actor),
    ]);
    let title = session.offersOnly ? labels.offers : labels.browse;
    if (session.searchQuery) {
      title = labels.search === storefrontLabelRegistry.search[session.locale]
        ? copy.searchResults(session.searchQuery)
        : session.locale === "ar"
          ? `نتائج ${labels.search}: ${session.searchQuery}`
          : `${labels.search} results: ${session.searchQuery}`;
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
        page: stack.length + 1,
        catalogKind: session.searchQuery ? "search" : "browse",
        cartCount: countCartUnits(cart),
        title,
        items: page.items,
        hasPrevious: stack.length > 0,
        hasNext: page.nextCursor !== null,
      },
      unavailableProduct: false,
    };
  }

  if (session.view === "cart") {
    const cart = await getBuyerCart(executor, actor);
    const { policy } = await checkoutViewPolicy(executor, storefront);
    const pickup = policy.fulfillment.method === "pickup";
    const buyerChoosesArea = policy.delivery.zoneSelection === "buyer_selection";
    const zoneId = pickup ? null : policy.delivery.defaultZoneId ?? cart.cart?.zoneId;
    const [availability, zones] = await Promise.all([
      getCartStockAvailability(executor, storefront.id, cart.items, {
        trackingEnabled: policy.inventory.trackingEnabled,
      }),
      zoneId && cart.items.length
        ? listEnabledShippingZones(executor, storefront.id, { includeFlatRate: policy.delivery.zoneSelection === "store_default" })
        : [],
    ]);
    const excess = quantityLimitExceeded(cart.items, policy);
    return {
      view: {
        kind: "cart",
        items: cartItems(cart, session.locale).map((item, index) => {
          const source = cart.items[index];
          const stockLimit = availability.get(item.skuId) ?? 0;
          const quantityLimit = Math.min(stockLimit, policy.quantity.maxPerSku);
          return {
            ...item,
            quantityLimit,
            availableQuantity: stockLimit < item.quantity ? stockLimit : null,
            unavailable: !source.saleEnabled || !source.categoryEnabled || source.productStatus !== "published",
            priceChanged: source.addedUnitPriceMinor !== null && source.addedUnitPriceMinor !== item.unitPriceMinor,
          };
        }),
        page: session.cartPage,
        editor: session.cartEditor,
        fulfillmentMethod: policy.fulfillment.method,
        pickupInstructions: pickup
          ? session.locale === "ar"
            ? policy.fulfillment.pickupInstructionsAr
            : policy.fulfillment.pickupInstructionsEn
          : null,
        quantityLimitExceeded: excess !== null,
        paymentUnavailable: pickup && policy.payments.availableMethods.length === 0,
        shippingFeeMinor: pickup
          ? 0
          : policy.delivery.stagingAreaRules && buyerChoosesArea && cart.cart?.otherAreaSelected
            ? policy.delivery.otherArea.feeMinor
            : zones.find((zone) => zone.id === zoneId && isDeliveryZoneAllowed(policy, zone))?.feeMinor ?? null,
        subtotalMinor: cart.subtotalMinor,
        currency: "EGP",
      },
      unavailableProduct: false,
    };
  }

  if (session.view === "checkout") {
    const cart = await getBuyerCart(executor, actor);
    const { policy, wallet, orderIntakeRevision } = await checkoutViewPolicy(executor, storefront);
    const pickup = policy.fulfillment.method === "pickup";
    const buyerChoosesArea = policy.delivery.zoneSelection === "buyer_selection";
    const loadedQuote =
      session.checkoutStep === "review" && session.checkoutQuoteId
        ? await getQuoteForBuyer(executor, actor, session.checkoutQuoteId)
        : null;
    const zones = pickup
      ? []
      : await listEnabledShippingZones(executor, storefront.id, { includeFlatRate: true });
    const quotedZone = loadedQuote?.zoneId
      ? zones.find((zone) => zone.id === loadedQuote.zoneId && zone.feeMinor === loadedQuote.shippingFeeMinor)
      : undefined;
    const pilotReview = controlledCodRequested(storefront.id) ||
      !!(loadedQuote && await isControlledQuote(executor, storefront.id, loadedQuote.id));
    const admissionCurrent = pilotReview && loadedQuote
      ? await visibleControlledReview(executor, presentationWitness, loadedQuote)
      : !pilotReview && (orderIntakeRevision === undefined || loadedQuote?.orderIntakeRevision === orderIntakeRevision);
    const quote =
      loadedQuote?.status === "pending" &&
      loadedQuote.cartRevision === cart.cart?.revision &&
      admissionCurrent &&
      isQuoteCurrent(loadedQuote, policy) &&
      pickupWalletMatchesQuote(loadedQuote, wallet) &&
      (pickup || loadedQuote.otherAreaSelected === true || isDeliveryZoneAllowed(policy, quotedZone ?? null))
        ? loadedQuote
        : null;
    const selectedZone = zones.find(
      (zone) => zone.id === (quote?.zoneId ?? cart.cart?.zoneId) &&
        (!policy.delivery.stagingAreaRules || isDeliveryZoneAllowed(policy, zone)),
    );
    const otherAreaSelected = policy.delivery.stagingAreaRules &&
      buyerChoosesArea &&
      policy.delivery.otherArea.feeMinor !== null &&
      (quote?.otherAreaSelected ?? cart.cart?.otherAreaSelected) === true;
    const shippingFeeMinor = quote?.shippingFeeMinor ?? selectedZone?.feeMinor ??
      (otherAreaSelected ? policy.delivery.otherArea.feeMinor : null) ?? 0;
    const lines = quote ? quoteLines(quote) : [];
    const step =
      pickup && policy.payments.availableMethods.length === 0
        ? "payment"
        : session.checkoutStep ??
          (cart.cart ? nextCheckoutStep(cart.cart, policy, { shippingZoneFirst: true }) : "review");
    const paymentMethod = quote?.paymentMethod ?? cart.cart?.paymentMethod ?? null;
    const zoneQuery = step === "zone" ? session.checkoutZoneQuery : null;
    const suggestedZoneId = policy.delivery.suggestedZoneId;
    const selectableZones = policy.delivery.stagingAreaRules
      ? zones.filter((zone) => isDeliveryZoneAllowed(policy, zone))
      : zones;
    const matchedZones = pickup ? [] : matchShippingZones(selectableZones, zoneQuery);
    // Highlight the suggestion once at the top without overwriting a buyer
    // selection or injecting an unrelated result into a destination search.
    const suggestion = !zoneQuery && matchedZones.find((zone) => zone.id === suggestedZoneId);
    const visibleZones = suggestion ? [suggestion, ...matchedZones.filter((zone) => zone !== suggestion)] : matchedZones;
    const fields = cart.cart
      ? effectiveCheckoutFields(cart.cart, policy)
      : { customerName: null, customerPhone: null, addressText: null, zoneId: null };
    const pickupInstructions = pickup
      ? session.locale === "ar"
        ? policy.fulfillment.pickupInstructionsAr
        : policy.fulfillment.pickupInstructionsEn
      : null;
    return {
      view: {
        kind: "checkout",
        step,
        items: cartItems(cart, session.locale),
        subtotalMinor: cart.subtotalMinor,
        shippingFeeMinor: pickup ? 0 : shippingFeeMinor,
        totalMinor: quote?.totalMinor ?? cart.subtotalMinor + (pickup ? 0 : shippingFeeMinor),
        currency: "EGP",
        fulfillmentMethod: policy.fulfillment.method,
        pickupInstructions,
        customerName: quote?.customerName ?? fields.customerName,
        customerPhone: quote?.customerPhone ?? fields.customerPhone,
        customerNameRequirement: policy.customer.name,
        customerPhoneRequirement: policy.customer.phone,
        addressText: quote?.addressText ?? fields.addressText,
        // A draft can retain an old zone while the buyer is on the payment
        // step. A redraw must not present the subtotal as a payable total.
        zoneId: policy.delivery.stagingAreaRules
          ? (quote ? quote.zoneId : selectedZone?.id ?? null)
          : quote?.zoneId ?? fields.zoneId,
        zoneName: quote
          ? session.locale === "ar"
            ? quote.zoneNameAr
            : quote.zoneNameEn
          : selectedZone
            ? session.locale === "ar"
              ? selectedZone.nameAr
              : selectedZone.nameEn
            : null,
        paymentMethod,
        paymentMethods: pilotReview ? policy.payments.availableMethods.filter((m) => m === "cod") : [...policy.payments.availableMethods],
        quantityLimitExceeded: quantityLimitExceeded(cart.items, policy) !== null,
        hideZoneChooser: !pickup && !buyerChoosesArea,
        otherAreaSelected,
        zoneSearch: zoneQuery !== null,
        zoneSearchTruncated: visibleZones.length > SHIPPING_ZONE_BUTTON_LIMIT,
        zones: visibleZones.slice(0, SHIPPING_ZONE_BUTTON_LIMIT).map((zone) => ({
          id: zone.id,
          name: session.locale === "ar" ? zone.nameAr : zone.nameEn,
          feeMinor: zone.feeMinor,
          suggested: zone.id === suggestedZoneId,
          destinations: zone.destinations,
        })),
        otherAreaAvailable: buyerChoosesArea,
        otherAreaFeeMinor: policy.delivery.otherArea.feeMinor,
        quote: quote
          ? {
              id: quote.id,
              version: quote.version,
              checkoutKey: quote.checkoutKey,
              fulfillmentMethod: quote.fulfillmentMethod,
              pickupInstructions:
                session.locale === "ar"
                  ? quote.pickupInstructionsAr
                  : quote.pickupInstructionsEn,
              paymentMethod: quote.paymentMethod,
              paymentRecipientName: quote.paymentRecipientName,
              paymentRecipientPhone: quote.paymentRecipientPhone,
              paymentInstructions:
                session.locale === "ar"
                  ? quote.paymentInstructionsAr
                  : quote.paymentInstructionsEn,
              paymentExpiresAt: quote.paymentExpiresAt,
              customerName: quote.customerName,
              customerPhone: quote.customerPhone,
              customerNameRequirement: quote.customerNameRequirement,
              customerPhoneRequirement: quote.customerPhoneRequirement,
              addressText: quote.addressText,
              zoneName:
                session.locale === "ar" ? quote.zoneNameAr : quote.zoneNameEn,
              shippingFeeMinor: quote.shippingFeeMinor,
              subtotalMinor: quote.subtotalMinor,
              totalMinor: quote.totalMinor,
              currency: "EGP",
              lines: lines.map((line) => {
                const current = cart.items.find((item) => item.skuId === line.skuId && item.productId === line.productId);
                const title = quoteNameSnapshot(line, current?.productName);
                return { skuId: line.skuId,
                  name: title ? displaySnapshotName(title, session.locale) : (session.locale === "ar" ? "منتج" : "Product"),
                  unitPriceMinor: line.unitPriceMinor, quantity: line.quantity, lineTotalMinor: line.lineTotalMinor };
              }),
            }
          : null,
      },
      unavailableProduct: false,
    };
  }

  if (session.view === "orders") {
    if (session.lastOrderId) {
      const order = await getBuyerOrder(executor, actor, session.lastOrderId);
      if (order) return { view: { kind: "order_detail", order, contactUsername }, unavailableProduct: false };
    }
    const stack = ordersCursorStackOf(session);
    const page = await listBuyerOrders(executor, actor, {
      limit: ORDERS_PAGE_SIZE,
      cursor: stack.at(-1),
    });
    return {
      view: {
        kind: "orders",
        items: page.items,
        hasPrevious: stack.length > 0,
        hasNext: page.nextCursor !== null,
      },
      unavailableProduct: false,
    };
  }

  const [categories, cart, offers] = await Promise.all([
    storefront.hiddenStorefrontEntries.includes("categories") ? [] : listBuyerCategories(executor, storefront.id, {
      locale: session.locale,
      limit: CATEGORY_PAGE_SIZE + 1,
    }),
    getBuyerCart(executor, actor),
    storefront.hiddenStorefrontEntries.includes("offers") ? null : getBuyerCatalog(executor, storefront.id, { locale: session.locale, limit: 1, offersOnly: true }),
  ]);
  return {
    view: {
      kind: "home",
      storeName:
        session.locale === "ar"
          ? storefront.nameAr || storefront.name
          : storefront.nameEn || storefront.name,
      greeting: session.locale === "ar" ? storefront.greetingAr : storefront.greetingEn,
      coverMediaId: storefront.coverMediaId,
      cartCount: countCartUnits(cart),
      hiddenEntries: storefront.hiddenStorefrontEntries,
      storefrontOrder: storefront.storefrontOrder,
      categoryLayout: storefront.categoryLayout,
      hasOffers: Boolean(offers?.items.length),
      contactUsername: contactUsername ?? null,
      hasMoreCategories: categories.length > CATEGORY_PAGE_SIZE,
      categories: categories.slice(0, CATEGORY_PAGE_SIZE).map((category) => ({ id: category.id, name: category.name })),
    },
    unavailableProduct: requestedProduct,
  };
}
