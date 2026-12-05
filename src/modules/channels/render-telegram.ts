import { defaultStorefrontOrder, isStorefrontOrder, type StorefrontAction } from "@/shared/storefront-menu";
import type { BuyerCatalogItem } from "../catalog";
import { CART_QUANTITY_MAX, type BuyerOrder } from "../checkout";
import type { ManualPaymentEvidence } from "@/db/schema";
import type { TelegramBoldEntity, TelegramInlineButton, TelegramKeyboard } from "./telegram-provider";
import { CART_PAGE_SIZE } from "./notices";
import type { ChannelView } from "./view-models";
import { renderOrderProgress } from "./order-progress";
import { channelBotCopy, formatChannelPrice } from "./copy";
import { encodeChannelCallback, type ChannelCallback } from "./validation";

export type RenderedChannelView = {
  keyboard: TelegramKeyboard;
  entities?: TelegramBoldEntity[];
} & (
  | { kind: "text"; text: string }
  | { kind: "photo"; photoUrl: string; mediaId?: string; caption: string }
);

export type RenderedReceipt = {
  text: string;
  keyboard: TelegramKeyboard;
};

const graphemes = new Intl.Segmenter();

export function truncateTelegramText(value: string, maximum: number): string {
  if (value.length <= maximum) return value;
  const end = graphemes.segment(value).containing(maximum - 1)?.index ?? 0;
  const clipped = value.slice(0, end);
  const isolateStart = clipped.lastIndexOf("\u2066");
  // If a price crosses the limit, omit the partial amount and its unclosed isolate.
  if (isolateStart > clipped.lastIndexOf("\u2069")) return `${clipped.slice(0, isolateStart).trimEnd()}…`;
  return `${clipped}…`;
}

export function productDescriptionPreview(description: string): string {
  return truncateTelegramText(description.replace(/\s+/g, " ").trim(), 220);
}

type ChannelActionRole = "primary" | "secondary" | "navigation" | "destructive" | "informational";

const roleStyles: Partial<Record<ChannelActionRole, TelegramInlineButton["style"]>> = {
  primary: "primary",
  destructive: "danger",
};

const buttonAppearance: Record<ChannelCallback["action"], { role: ChannelActionRole; icon?: string; style?: "success" }> = {
  browse: { role: "primary", icon: "🛍️" },
  cart: { role: "primary", icon: "🛒" },
  cart_next: { role: "navigation" },
  cart_previous: { role: "navigation" },
  cart_edit: { role: "secondary" },
  cart_edit_list: { role: "navigation" },
  cart_select: { role: "navigation" },
  cart_done: { role: "navigation" },
  quantity: { role: "primary", icon: "➕" },
  add_to_cart: { role: "primary", icon: "🛒", style: "success" },
  checkout_start: { role: "primary", icon: "✅", style: "success" },
  confirm_cod: { role: "primary", icon: "✅", style: "success" },
  pay_start: { role: "primary", icon: "💳", style: "success" },
  remove_item: { role: "destructive", icon: "🗑️" },
  search: { role: "secondary", icon: "🔎" },
  ask_seller: { role: "secondary", icon: "💬" },
  locale: { role: "secondary" },
  qty: { role: "secondary" },
  checkout_edit: { role: "secondary" },
  payment_method: { role: "secondary" },
  zone: { role: "secondary", icon: "📍" },
  home: { role: "navigation", icon: "🏠" },
  categories: { role: "navigation", icon: "📂" },
  category: { role: "navigation", icon: "📁" },
  languages: { role: "navigation", icon: "🌐" },
  offers: { role: "navigation", icon: "🏷️" },
  product: { role: "navigation" },
  gallery: { role: "navigation" },
  product_details: { role: "informational" },
  product_compact: { role: "navigation" },
  resume: { role: "navigation" },
  back: { role: "navigation" },
  next: { role: "navigation" },
  previous: { role: "navigation" },
  quantity_back: { role: "navigation" },
  orders_next: { role: "navigation" },
  orders_previous: { role: "navigation" },
  receipt_home: { role: "navigation" },
  orders: { role: "informational", icon: "📦" },
  order_detail: { role: "informational" },
  receipt_order: { role: "informational" },
  receipt_orders: { role: "informational" },
};

function button(text: string, callback: ChannelCallback): TelegramInlineButton {
  const { icon, role, style = roleStyles[role] } = buttonAppearance[callback.action];
  return {
    text: truncateTelegramText(icon ? `${icon} ${text}` : text, 40),
    callbackData: encodeChannelCallback(callback),
    ...(style ? { style } : {}),
  };
}

function commonRows(locale: "ar" | "en", revision: number): TelegramKeyboard {
  const copy = channelBotCopy[locale];
  return [
    [
      button(copy.home, { action: "home", revision }),
      button(copy.myOrders, { action: "orders", revision }),
      button(copy.search, { action: "search", revision }),
    ],
    [button(copy.language, { action: "languages", revision })],
  ];
}

export function productAvailability(item: BuyerCatalogItem, locale: "ar" | "en"): string {
  const copy = channelBotCopy[locale];
  if (item.saleEnabled === false) return locale === "ar" ? "البيع متوقف مؤقتًا" : "Sale temporarily paused";
  return item.inStock ? copy.inStock : copy.outOfStock;
}

function itemLine(item: BuyerCatalogItem, locale: "ar" | "en"): string {
  const stock = productAvailability(item, locale);
  return `• ${item.name} — ${formatChannelPrice(item.priceMinor, locale)} (${stock})`;
}

function summaryLines(
  subtotalMinor: number,
  shippingFeeMinor: number,
  totalMinor: number,
  locale: "ar" | "en",
): string[] {
  const copy = channelBotCopy[locale];
  return [
    `${copy.subtotal}: ${formatChannelPrice(subtotalMinor, locale)}`,
    `${copy.shipping}: ${shippingFeeMinor === 0 ? copy.freeShipping : formatChannelPrice(shippingFeeMinor, locale)}`,
    `${copy.total}: ${formatChannelPrice(totalMinor, locale)}`,
  ];
}

const fulfillmentLabels = {
  pending: ["تم تسجيل الطلب", "Order placed"],
  accepted: ["قبله التاجر", "Accepted by merchant"],
  preparing: ["قيد التجهيز", "Preparing"],
  shipped: ["تم الشحن", "Shipped"],
  delivered: ["تم التسليم", "Delivered"],
  collected: ["تم التسليم", "Delivered"],
  delivery_failed: ["تعذّر التسليم", "Delivery failed"],
  cancelled: ["ملغي", "Cancelled"],
  returned: ["مرتجع", "Returned"],
} satisfies Record<BuyerOrder["fulfillmentStatus"], readonly [string, string]>;

function fulfillmentStatus(order: BuyerOrder, locale: "ar" | "en"): string {
  return fulfillmentLabels[order.fulfillmentStatus][locale === "ar" ? 0 : 1];
}

function paymentStatus(order: BuyerOrder, locale: "ar" | "en"): string {
  const copy = channelBotCopy[locale];
  switch (order.paymentStatus) {
    case "wallet_awaiting_proof":
      return copy.walletAwaitingProof;
    case "wallet_under_review":
      return copy.walletUnderReview;
    case "wallet_verified":
      return copy.walletVerified;
    case "wallet_rejected":
      return copy.walletRejected;
    case "wallet_expired":
      return copy.walletExpired;
    case "wallet_cancelled":
      return copy.walletCancelled;
    case "wallet_refund_due":
      return copy.walletRefundDue;
    case "cod_collected":
      return locale === "ar" ? "تم التحصيل" : "Payment collected";
    case "cod_cancelled":
      return locale === "ar" ? "أُلغي التحصيل" : "Collection cancelled";
    case "cod_pending":
      return copy.codPending;
  }
}

function formatPaymentDate(value: Date, locale: "ar" | "en"): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
}

export function renderChannelView(
  view: ChannelView,
  input: { locale: "ar" | "en"; revision: number; appOrigin: string; botUsername?: string | null; quantityWidgetEnabled?: boolean; productDetails?: boolean },
): RenderedChannelView {
  const copy = channelBotCopy[input.locale];
  const cartLabel = "cartCount" in view && view.cartCount > 0
    ? `${copy.cart} (${view.cartCount})`
    : copy.cart;
  if (view.kind === "home") {
    const lines = [view.storeName];
    if (view.greeting) lines.push("", view.greeting);
    const revision = input.revision;
    const categoryButtons = view.categories.map((category) =>
      button(category.name, { action: "category", revision, id: category.id }),
    );
    const categoryRows: TelegramKeyboard = [];
    if (view.categoryLayout === "expanded") {
      for (let index = 0; index < categoryButtons.length; index += 2) {
        categoryRows.push(categoryButtons.slice(index, index + 2));
      }
      if (view.hasMoreCategories) categoryRows.push([button(copy.categories, { action: "categories", revision })]);
    } else if (categoryButtons.length) {
      categoryRows.push([button(copy.categories, { action: "categories", revision })]);
    }
    const rows: Record<StorefrontAction, TelegramKeyboard> = {
      products: [[button(copy.browse, { action: "browse", revision })]],
      cart: [[button(cartLabel, { action: "cart", revision })]],
      offers: view.hasOffers ? [[button(input.locale === "ar" ? "العروض" : "Offers", { action: "offers", revision })]] : [],
      categories: categoryRows,
      contact: view.contactUsername && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(view.contactUsername)
        ? [[{ text: input.locale === "ar" ? "💬 تواصل معنا" : "💬 Contact us", url: `https://t.me/${view.contactUsername}` }]] : [],
      orders: [[button(copy.myOrders, { action: "orders", revision })]],
      search: [[button(copy.search, { action: "search", revision })]],
      locale: [[button(copy.language, { action: "languages", revision })]],
    };
    const order = isStorefrontOrder(view.storefrontOrder) ? view.storefrontOrder : defaultStorefrontOrder;
    const keyboard = order.flatMap((action) =>
      action !== "products" && action !== "cart" && view.hiddenEntries.includes(action) ? [] : rows[action],
    );
    return view.coverMediaId
      ? {
          kind: "photo",
          photoUrl: `${input.appOrigin}/api/media/${view.coverMediaId}`,
          mediaId: view.coverMediaId,
          caption: truncateTelegramText(lines.join("\n"), 1_000),
          keyboard,
        }
      : { kind: "text", text: truncateTelegramText(lines.join("\n"), 3_800), keyboard };
  }

  if (view.kind === "languages") {
    return {
      kind: "text",
      text: input.locale === "ar" ? "اللغات\n\nاختر لغة المتجر" : "Languages\n\nChoose your store language",
      keyboard: [
        [button("العربية", { action: "locale", revision: input.revision, locale: "ar" }),
          button("English", { action: "locale", revision: input.revision, locale: "en" })],
        [button(copy.back, { action: "back", revision: input.revision })],
      ],
    };
  }
  if (view.kind === "categories") {
    const navigation = [
      ...(view.hasPrevious ? [button(copy.previous, { action: "previous", revision: input.revision })] : []),
      ...(view.hasNext ? [button(copy.next, { action: "next", revision: input.revision })] : []),
    ];
    return {
      kind: "text",
      text: view.categories.length ? copy.categories : `${copy.categories}\n\n${copy.empty}`,
      keyboard: [
        ...view.categories.map((category) => [button(category.name, { action: "category", revision: input.revision, id: category.id })]),
        ...(navigation.length ? [navigation] : []),
        [button(copy.browse, { action: "browse", revision: input.revision })],
        [button(copy.home, { action: "home", revision: input.revision }),
          button(cartLabel, { action: "cart", revision: input.revision })],
      ],
    };
  }

  if (view.kind === "results") {
    const lines = [view.title];
    if (view.items.length === 0) {
      lines.push("", copy.empty);
    } else {
      lines.push("", ...view.items.map((item) => itemLine(item, input.locale)));
    }
    const keyboard: TelegramKeyboard = view.items.map((item) => [
      button(item.name, { action: "product", revision: input.revision, id: item.id }),
    ]);
    const navigation: ReturnType<typeof button>[] = [];
    if (view.hasPrevious) {
      navigation.push(button(copy.previous, { action: "previous", revision: input.revision }));
    }
    if (view.hasNext) {
      navigation.push(button(copy.next, { action: "next", revision: input.revision }));
    }
    if (navigation.length > 0) keyboard.push(navigation);
    keyboard.push([button(cartLabel, { action: "cart", revision: input.revision })]);
    keyboard.push(...commonRows(input.locale, input.revision));
    return {
      kind: "text",
      text: truncateTelegramText(lines.join("\n"), 3_800),
      keyboard,
    };
  }

  if (view.kind === "cart") {
    const resume = button(input.locale === "ar" ? "متابعة التسوق" : "Continue shopping", {
      action: "resume",
      revision: input.revision,
    });
    if (view.items.length === 0) {
      return {
        kind: "text",
        text: `${copy.cartTitle}\n\n${copy.cartEmpty}`,
        keyboard: [
          [resume],
          ...commonRows(input.locale, input.revision),
        ],
      };
    }
    const ar = input.locale === "ar";
    const { revision, locale } = input;
    const pieces = view.items.reduce((total, item) => total + item.quantity, 0);
    const pageCount = Math.ceil(view.items.length / CART_PAGE_SIZE);
    const page = Math.min(view.page ?? 0, pageCount - 1);
    const start = page * CART_PAGE_SIZE;
    const items = view.items.slice(start, start + CART_PAGE_SIZE);
    const selected = items.find(({ skuId }) => skuId === view.editor?.skuId);
    // A neutral line needs a direction mark to follow the surrounding RTL text.
    const divider = `${ar ? "\u200F" : ""}────────────────`;
    let text = "";
    const entities: TelegramBoldEntity[] = [];
    function line(value: string, bold = false) {
      if (text) text += "\n";
      if (bold) entities.push({ type: "bold", offset: text.length, length: value.length });
      text += value;
    }
    const heading = (item: typeof items[number], index: number) => `${start + index + 1}. ${item.name}`;

    line(view.editor ? (ar ? "تعديل السلة" : "Edit cart") : `${copy.cartTitle} (${pieces})`, true);
    if (!selected && pageCount > 1) {
      line(ar ? `صفحة ${page + 1} من ${pageCount}` : `Page ${page + 1} of ${pageCount}`);
    }
    line("");
    const keyboard: TelegramKeyboard = [];
    if (view.editor && !selected) {
      line(ar ? "اختر الصنف الذي تريد تعديله." : "Choose an item to edit.");
      for (const [index, item] of items.entries()) {
        keyboard.push([button(heading(item, index), { action: "cart_select", revision, id: item.skuId })]);
      }
    } else {
      for (const [index, item] of items.entries()) {
        if (selected && item !== selected) continue;
        if (!selected && index > 0) line(divider);
        line(truncateTelegramText(heading(item, index), 100), true);
        const amount = formatChannelPrice(item.lineTotalMinor, locale);
        line(item.quantity === 1
          ? `${ar ? "قطعة واحدة" : "1 unit"} · ${amount}`
          : `${item.quantity} × ${formatChannelPrice(item.unitPriceMinor, locale)} = ${amount}`);
        if (item.unavailable) line(ar ? "الصنف غير متاح الآن. أزله للمتابعة." : "Unavailable. Remove this item to continue.");
        else if (item.availableQuantity !== null) line(copy.cartAvailableQuantity(item.availableQuantity));
        if (item.priceChanged) line(ar ? "تغيّر سعر الوحدة. راجع السعر الحالي قبل الطلب." : "Unit price changed. Review the current price before ordering.");
      }
    }
    line(divider);
    line(pageCount > 1
      ? (ar ? "ملخص السلة بالكامل" : "Entire cart summary")
      : (ar ? "ملخص السلة" : "Cart summary"), true);
    line(`${ar ? "مجموع المنتجات" : "Items subtotal"}: ${formatChannelPrice(view.subtotalMinor, locale)}`);
    const shipping = view.shippingFeeMinor;
    if (shipping == null) {
      line(`${copy.shipping}: ${ar ? "يُحسب عند إتمام الطلب" : "Calculated at checkout"}`);
    } else {
      line(`${copy.shipping}: ${shipping === 0 ? copy.freeShipping : formatChannelPrice(shipping, locale)}`);
      line("");
      line(`${ar ? "الإجمالي للدفع" : "Total to pay"}: ${formatChannelPrice(view.subtotalMinor + shipping, locale)}`, true);
    }

    const blocked = view.items.some((item) => item.unavailable || item.availableQuantity !== null);
    if (!view.editor && blocked && !items.some((item) => item.unavailable || item.availableQuantity !== null)) {
      line(ar ? "راجع الأصناف غير المتاحة أو الناقصة في الصفحات الأخرى." : "Review unavailable items or stock shortages on the other pages.");
    }
    if (selected) {
      const controls: TelegramInlineButton[] = [];
      const id = selected.skuId;
      if (!selected.unavailable) {
        controls.push(button("−", { action: "qty", revision, id, quantity: selected.quantity - 1 }));
        const limit = Math.min(CART_QUANTITY_MAX, selected.quantityLimit ?? CART_QUANTITY_MAX);
        if (selected.availableQuantity === null && selected.quantity < limit) {
          controls.push(button("+", { action: "qty", revision, id, quantity: selected.quantity + 1 }));
        }
      }
      controls.push(button(copy.remove, { action: "remove_item", revision, id }));
      keyboard.push(controls);
      if (view.items.length > 1) {
        keyboard.push([button(ar ? "اختيار صنف آخر" : "Choose another item", { action: "cart_edit_list", revision })]);
      }
    } else if (pageCount > 1) {
      keyboard.push([
        ...(page > 0 ? [button(ar ? "السابق" : "Previous", { action: "cart_previous", revision })] : []),
        ...(page + 1 < pageCount ? [button(ar ? "التالي" : "Next", { action: "cart_next", revision })] : []),
      ]);
    }
    if (view.editor) {
      keyboard.push([button(ar ? "تم" : "Done", { action: "cart_done", revision })]);
    } else {
      if (!blocked) keyboard.push([button(ar ? "إتمام الطلب" : copy.checkout, { action: "checkout_start", revision })]);
      keyboard.push([button(ar ? "تعديل السلة" : "Edit cart", { action: "cart_edit", revision }), resume]);
    }
    return { kind: "text", text, keyboard, entities };
  }

  if (view.kind === "checkout") {
    if (view.step === "name" || view.step === "phone" || view.step === "address") {
      const prompt =
        view.step === "name"
          ? copy.enterName
          : view.step === "phone"
            ? copy.enterPhone
            : !view.hideZoneChooser && view.zoneName
              ? copy.enterAddressInZone(view.zoneName)
              : copy.enterAddress;
      const current =
        view.step === "name"
          ? view.customerName
          : view.step === "phone"
            ? view.customerPhone
            : view.addressText;
      return {
        kind: "text",
        text: `${copy.checkoutTitle}\n\n${prompt}${current ? `\n\n${current}` : ""}`,
        keyboard: [
          [
            button(copy.back, { action: "back", revision: input.revision }),
            button(copy.cart, { action: "cart", revision: input.revision }),
            button(copy.home, { action: "home", revision: input.revision }),
          ],
        ],
      };
    }
    if (view.step === "payment") {
      const hasMethods = view.paymentMethods.length > 0;
      const lines = [
        copy.checkoutTitle,
        "",
        hasMethods ? copy.paymentChoiceTitle : copy.noCheckoutPayments,
        ...(hasMethods && view.zoneId ? ["", `${copy.total}: ${formatChannelPrice(view.totalMinor, input.locale)}`] : []),
      ];
      const methodLabels = { cod: copy.payCod, manual_wallet: copy.payWallet };
      const keyboard: TelegramKeyboard = view.paymentMethods.map((method) => [
        button(methodLabels[method], { action: "payment_method", revision: input.revision, method }),
      ]);
      if (!hasMethods) {
        keyboard.push([button(copy.checkout, { action: "checkout_start", revision: input.revision })]);
      }
      keyboard.push([
        button(copy.back, { action: "back", revision: input.revision }),
        button(copy.cart, { action: "cart", revision: input.revision }),
        button(copy.home, { action: "home", revision: input.revision }),
      ]);
      return { kind: "text", text: truncateTelegramText(lines.join("\n"), 3_800), keyboard };
    }
    if (view.step === "zone") {
      if (view.hideZoneChooser) {
        return {
          kind: "text", text: copy.checkoutTitle,
          keyboard: [[button(copy.checkout, { action: "checkout_start", revision: input.revision })],
            [button(copy.back, { action: "back", revision: input.revision })]],
        };
      }
      const lines = [copy.checkoutTitle, "", copy.chooseZone];
      if (view.zones.length === 0) lines.push("", view.zoneSearch ? copy.noZoneMatches : copy.noZones);
      if (view.zoneSearchTruncated) lines.push("", copy.searchShippingZones);
      const keyboard: TelegramKeyboard = view.zones.map((zone) => [
        button(`${zone.name} — ${formatChannelPrice(zone.feeMinor, input.locale)}`, {
          action: "zone",
          revision: input.revision,
          id: zone.id,
        }),
      ]);
      keyboard.push([
        button(copy.back, { action: "back", revision: input.revision }),
        button(copy.cart, { action: "cart", revision: input.revision }),
        button(copy.home, { action: "home", revision: input.revision }),
      ]);
      return { kind: "text", text: truncateTelegramText(lines.join("\n"), 3_800), keyboard };
    }

    if (!view.quote) {
      return {
        kind: "text",
        text: `${copy.checkoutTitle}\n\n${copy.checkoutStale}`,
        keyboard: [
          [button(copy.checkout, { action: "checkout_start", revision: input.revision })],
          [
            button(copy.cart, { action: "cart", revision: input.revision }),
            button(copy.home, { action: "home", revision: input.revision }),
          ],
        ],
      };
    }
    const quote = view.quote;
    const lines = [copy.reviewTitle, ""];
    for (const line of quote.lines) {
      lines.push(
        `• ${line.name} × ${line.quantity} — ${formatChannelPrice(line.lineTotalMinor, input.locale)}`,
      );
    }
    lines.push("", ...summaryLines(quote.subtotalMinor, quote.shippingFeeMinor, quote.totalMinor, input.locale));
    if (quote.paymentMethod === "manual_wallet") {
      lines.push("", copy.payWallet);
      if (quote.paymentRecipientName) {
        lines.push(`${copy.walletRecipient}: ${quote.paymentRecipientName}`);
      }
      if (quote.paymentRecipientPhone) {
        lines.push(`${copy.walletRecipientPhone}: ${quote.paymentRecipientPhone}`);
      }
      if (quote.paymentInstructions) {
        lines.push("", quote.paymentInstructions);
      }
      if (quote.paymentExpiresAt) {
        lines.push(
          `${copy.walletExpires}: ${formatPaymentDate(quote.paymentExpiresAt, input.locale)}`,
        );
      }
    } else {
      lines.push("", copy.codPending);
    }
    lines.push(
      "",
      `${copy.nameLabel}: ${quote.customerName}`,
      `${copy.phoneLabel}: ${quote.customerPhone}`,
      `${copy.addressLabel}: ${quote.addressText}`,
      ...(view.hideZoneChooser ? [] : [`${copy.zoneLabel}: ${quote.zoneName}`]),
    );
    const keyboard: TelegramKeyboard = [
      [
        button(copy.editName, { action: "checkout_edit", revision: input.revision, field: "name" }),
        button(copy.editPhone, { action: "checkout_edit", revision: input.revision, field: "phone" }),
      ],
      [
        button(copy.editAddress, { action: "checkout_edit", revision: input.revision, field: "address" }),
        ...(view.hideZoneChooser ? [] : [button(copy.changeZone, { action: "checkout_edit", revision: input.revision, field: "zone" })]),
        ...(view.paymentMethods.length > 1
          ? [button(copy.editPaymentMethod, { action: "checkout_edit", revision: input.revision, field: "payment" })]
          : []),
      ],
      [
        button(
          quote.paymentMethod === "manual_wallet" ? copy.confirmWalletOrder : copy.confirmCod,
          {
            action: "confirm_cod",
            revision: input.revision,
            key: quote.checkoutKey,
            version: quote.version,
          },
        ),
      ],
      [
        button(copy.cart, { action: "cart", revision: input.revision }),
        button(copy.home, { action: "home", revision: input.revision }),
      ],
    ];
    return { kind: "text", text: truncateTelegramText(lines.join("\n"), 3_800), keyboard };
  }

  if (view.kind === "order_detail") {
    const { order } = view;
    const ar = input.locale === "ar";
    const lines = [
      `${copy.orderNumberLabel}: ${order.orderNumber}`,
      `${copy.orderStatusLabel}: ${fulfillmentStatus(order, input.locale)}`,
      `${ar ? "حالة الدفع" : "Payment status"}: ${paymentStatus(order, input.locale)}`,
      `${copy.total}: ${formatChannelPrice(order.totalMinor, input.locale)}`,
    ];
    lines.push("", ...renderOrderProgress(order, input.locale));
    lines.push(`${ar ? "آخر تحديث" : "Last updated"}: ${formatPaymentDate(order.updatedAt, input.locale)}`);
    if (order.carrier) lines.push(`${ar ? "شركة الشحن" : "Carrier"}: ${order.carrier}`);
    if (order.trackingNumber) lines.push(`${ar ? "رقم التتبع" : "Tracking number"}: ${order.trackingNumber}`);
    return {
      kind: "text",
      text: lines.join("\n"),
      keyboard: [
        [button(ar ? "تحديث الحالة" : "Refresh status", { action: "order_detail", revision: input.revision, id: order.id })],
        [
          button(copy.myOrders, { action: "orders", revision: input.revision }),
          button(copy.home, { action: "home", revision: input.revision }),
        ],
      ],
    };
  }

  if (view.kind === "orders") {
    const lines = [copy.ordersTitle, ""];
    if (view.items.length === 0) lines.push(copy.noOrders);
    for (const order of view.items) {
      lines.push(
        `• ${copy.orderNumberLabel}: ${order.orderNumber} — ${formatChannelPrice(order.totalMinor, input.locale)}`,
        `  ${copy.orderStatusLabel}: ${fulfillmentStatus(order, input.locale)} · ${paymentStatus(order, input.locale)}`,
      );
    }
    const keyboard: TelegramKeyboard = view.items.map((order) => [
      button(
        `${input.locale === "ar" ? "متابعة" : "Track"} ${order.orderNumber}`,
        { action: "order_detail", revision: input.revision, id: order.id },
      ),
    ]);
    const navigation: ReturnType<typeof button>[] = [];
    if (view.hasPrevious) {
      navigation.push(
        button(copy.previous, { action: "orders_previous", revision: input.revision }),
      );
    }
    if (view.hasNext) {
      navigation.push(button(copy.next, { action: "orders_next", revision: input.revision }));
    }
    if (navigation.length > 0) keyboard.push(navigation);
    keyboard.push(...commonRows(input.locale, input.revision));
    return { kind: "text", text: truncateTelegramText(lines.join("\n"), 3_800), keyboard };
  }

  const product = view.product;
  const ar = input.locale === "ar";
  const { revision } = input;
  const price = formatChannelPrice(product.priceMinor, input.locale);
  const inStock = product.inStock && product.availableQuantity !== 0;
  const status = [productAvailability({ ...product, inStock }, input.locale)];
  if (view.cartQuantity > 0) status.push(copy.inCart(view.cartQuantity));
  const entities: TelegramBoldEntity[] = [
    { type: "bold", offset: 0, length: product.name.length },
    { type: "bold", offset: product.name.length + 1, length: price.length },
  ];
  const cart = button(cartLabel, { action: "cart", revision });
  if (input.productDetails) {
    return {
      kind: "text",
      text: [product.name, price, ...status, "", product.description].join("\n"),
      entities,
      keyboard: [
        [button(ar ? "العودة للمنتج" : "Back to product", { action: "product_compact", revision })],
        [cart, button(copy.home, { action: "home", revision })],
      ],
    };
  }

  const keyboard: TelegramKeyboard = [];
  if (inStock && view.cartQuantity === 0) {
    keyboard.push([button(copy.addToCart, { action: "add_to_cart", revision, id: product.id })]);
  } else if (view.cartQuantity > 0) {
    const canReduce = product.saleEnabled !== false;
    const decrement = button(canReduce ? "−" : copy.remove, {
      action: "qty", revision, id: product.skuId, quantity: canReduce ? view.cartQuantity - 1 : 0,
    });
    const quantityLimit = Math.min(product.availableQuantity ?? CART_QUANTITY_MAX, CART_QUANTITY_MAX);
    const canIncrease = inStock && view.cartQuantity < quantityLimit;
    keyboard.push([decrement, ...(canIncrease ? [
      button("+", { action: "qty", revision, id: product.skuId, quantity: view.cartQuantity + 1 }),
    ] : [])]);
  }
  keyboard.push([cart]);

  if (inStock && input.quantityWidgetEnabled) {
    keyboard.push([button(ar ? "اختيار الكمية" : "Choose quantity", { action: "quantity", revision })]);
  }

  const gallery = view.imageMediaIds ?? (product.imageMediaId ? [product.imageMediaId] : []);
  const photoIndex = gallery[view.photoIndex ?? 0] ? view.photoIndex ?? 0 : 0;
  const photoId = gallery[photoIndex];
  if (photoId && gallery.length > 1) {
    status.push(ar ? `الصورة ${photoIndex + 1} من ${gallery.length}` : `Image ${photoIndex + 1} of ${gallery.length}`);
    keyboard.unshift([
      button(ar ? "› السابقة" : "‹ Previous", { action: "gallery", index: (photoIndex + gallery.length - 1) % gallery.length, revision }),
      button(ar ? "التالية ‹" : "Next ›", { action: "gallery", index: (photoIndex + 1) % gallery.length, revision }),
    ]);
  }

  const preview = productDescriptionPreview(product.description);
  if (preview !== product.description.trim()) {
    keyboard.push([button(ar ? "الوصف الكامل" : "Full description", { action: "product_details", revision })]);
  }
  const contact = [button(copy.askSeller, { action: "ask_seller", revision })];
  if (input.botUsername && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(input.botUsername)) {
    const productUrl = `https://t.me/${input.botUsername}?start=p_${product.id}`;
    const shareQuery = new URLSearchParams({ url: productUrl, text: product.name });
    contact.push({ text: ar ? "مشاركة المنتج" : "Share product", url: `https://t.me/share/url?${shareQuery}` });
  }
  keyboard.push(
    contact,
    [button(copy.back, { action: "back", revision }), button(copy.home, { action: "home", revision })],
    [button(copy.myOrders, { action: "orders", revision }), button(copy.search, { action: "search", revision }),
      button(copy.language, { action: "languages", revision })],
  );
  const text = [product.name, price, ...status, ...(preview ? ["", preview] : [])].join("\n");
  if (photoId) {
    return {
      kind: "photo",
      photoUrl: `${input.appOrigin}/api/media/${photoId}`,
      mediaId: photoId,
      caption: text,
      keyboard,
      entities,
    };
  }
  return { kind: "text", text, keyboard, entities };
}

export function renderWalletInstructions(
  order: BuyerOrder,
  input: { locale: "ar" | "en"; revision: number },
): RenderedReceipt {
  const copy = channelBotCopy[input.locale];
  const lines = [
    copy.receiptTitle,
    copy.walletInstructionsTitle,
    "",
    `${copy.walletOrderNumber}: ${order.orderNumber}`,
    `${copy.walletAmount}: ${formatChannelPrice(order.totalMinor, input.locale)}`,
  ];
  if (order.paymentRecipientName) {
    lines.push(`${copy.walletRecipient}: ${order.paymentRecipientName}`);
  }
  if (order.paymentRecipientPhone) {
    lines.push(`${copy.walletRecipientPhone}: ${order.paymentRecipientPhone}`);
  }
  if (order.paymentExpiresAt) {
    lines.push(
      `${copy.walletExpires}: ${formatPaymentDate(order.paymentExpiresAt, input.locale)}`,
    );
  }
  const instructions =
    input.locale === "ar" ? order.paymentInstructionsAr : order.paymentInstructionsEn;
  if (instructions) lines.push("", `${copy.walletCustomInstructions}: ${instructions}`);
  lines.push("", copy.senderPhonePrompt);
  return {
    text: truncateTelegramText(lines.join("\n"), 3_800),
    keyboard: [
      [button(input.locale === "ar" ? "متابعة الطلب" : "Track order", {
        action: "receipt_order", revision: input.revision, id: order.id,
      })],
      [
        button(copy.sendTransferProof, {
          action: "pay_start",
          revision: input.revision,
          id: order.id,
        }),
      ],
      [
        button(copy.viewOrders, { action: "receipt_orders", revision: input.revision }),
        button(copy.home, { action: "receipt_home", revision: input.revision }),
      ],
    ],
  };
}

export function renderPaymentAcknowledgement(
  order: BuyerOrder,
  evidence: ManualPaymentEvidence,
  input: { locale: "ar" | "en"; revision: number },
): RenderedReceipt {
  const copy = channelBotCopy[input.locale];
  const lines = [
    copy.paymentAckTitle,
    "",
    copy.paymentAckBody(
      order.orderNumber,
      formatChannelPrice(order.totalMinor, input.locale),
    ),
  ];
  if (evidence.late) {
    lines.push("", copy.paymentLateAck);
  }
  return {
    text: truncateTelegramText(lines.join("\n"), 3_800),
    keyboard: [
      [button(input.locale === "ar" ? "متابعة الطلب" : "Track order", {
        action: "receipt_order", revision: input.revision, id: order.id,
      })],
      [
        button(copy.returnAction, {
          action: "receipt_home",
          revision: input.revision,
        }),
      ],
      [
        button(copy.viewOrders, {
          action: "receipt_orders",
          revision: input.revision,
        }),
      ],
    ],
  };
}

export function renderReceipt(
  order: BuyerOrder,
  input: { locale: "ar" | "en"; revision: number },
): RenderedReceipt {
  const copy = channelBotCopy[input.locale];
  const status = paymentStatus(order, input.locale);
  return {
    text: `${copy.receiptTitle}\n\n${copy.receiptBody(
      order.orderNumber,
      formatChannelPrice(order.totalMinor, input.locale),
      status,
    )}`,
    keyboard: [
      [button(input.locale === "ar" ? "متابعة الطلب" : "Track order", {
        action: "receipt_order", revision: input.revision, id: order.id,
      })],
      [
        button(copy.viewOrders, { action: "receipt_orders", revision: input.revision }),
        button(copy.home, { action: "receipt_home", revision: input.revision }),
      ],
    ],
  };
}

export function renderQuantityNavigation(cartCount: number, locale: "ar" | "en", revision: number): TelegramKeyboard {
  const copy = channelBotCopy[locale];
  return [
    [button(copy.back, { action: "quantity_back", revision }),
      button(cartCount ? `${copy.cart} (${cartCount})` : copy.cart, { action: "cart", revision })],
  ];
}
