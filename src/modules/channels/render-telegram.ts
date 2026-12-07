import { defaultStorefrontOrder, isStorefrontOrder, type StorefrontAction } from "@/shared/storefront-menu";
import {
  hasStorefrontLabelOverride,
  isolateStorefrontLabel,
  resolveStorefrontLabels,
  type ResolvedStorefrontLabels,
  type StorefrontLabelOverridesByLocale,
} from "@/shared/storefront-labels";
import type { BuyerCatalogItem } from "../catalog";
import { CART_QUANTITY_MAX, type BuyerOrder } from "../checkout";
import type { ManualPaymentEvidence } from "@/db/schema";
import type { TelegramTextEntity, TelegramInlineButton, TelegramKeyboard } from "./telegram-provider";
import { CART_PAGE_SIZE } from "./notices";
import type { ChannelView } from "./view-models";
import { renderOrderProgress } from "./order-progress";
import { channelBotCopy, formatChannelPrice, formatProductPrice, storefrontIcon } from "./copy";
import { encodeChannelCallback, type ChannelCallback } from "./validation";
import { boldTitle, screenTitle } from "./message-format";
import { conversationEntry } from "./conversations/relay-copy";

export type RenderedChannelView = {
  keyboard: TelegramKeyboard;
  entities?: TelegramTextEntity[];
} & (
  | { kind: "text"; text: string }
  | { kind: "photo"; photoUrl: string; mediaId?: string; caption: string }
);

export type RenderedReceipt = {
  entities?: TelegramTextEntity[];
  text: string;
  keyboard: TelegramKeyboard;
};

const graphemes = new Intl.Segmenter();

export function truncateTelegramText(value: string, maximum: number): string {
  if (value.length <= maximum) return value;
  const end = graphemes.segment(value).containing(maximum - 1)?.index ?? 0;
  const clipped = value.slice(0, end);
  const isolateStart = Math.max(
    clipped.lastIndexOf("\u2066"),
    clipped.lastIndexOf("\u2067"),
    clipped.lastIndexOf("\u2068"),
  );
  // If a price or isolated label crosses the limit, omit the partial run and
  // its unclosed isolate instead of leaking a direction control.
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
  browse: { role: "primary", icon: storefrontIcon.products },
  cart: { role: "primary", icon: storefrontIcon.cart },
  cart_next: { role: "navigation" },
  cart_previous: { role: "navigation" },
  cart_edit: { role: "secondary" },
  cart_edit_list: { role: "navigation" },
  cart_select: { role: "navigation" },
  cart_done: { role: "navigation" },
  quantity: { role: "primary", icon: "➕" },
  add_to_cart: { role: "primary", icon: storefrontIcon.cart, style: "success" },
  checkout_start: { role: "primary", icon: storefrontIcon.confirmed, style: "success" },
  confirm_cod: { role: "primary", icon: storefrontIcon.confirmed, style: "success" },
  pay_start: { role: "primary", icon: storefrontIcon.payment, style: "success" },
  remove_item: { role: "destructive", icon: storefrontIcon.remove },
  search: { role: "secondary", icon: storefrontIcon.search },
  ask_seller: { role: "secondary", icon: storefrontIcon.support },
  locale: { role: "secondary" },
  qty: { role: "secondary" },
  checkout_edit: { role: "secondary" },
  payment_method: { role: "secondary" },
  zone: { role: "secondary", icon: storefrontIcon.address },
  home: { role: "navigation", icon: storefrontIcon.home },
  categories: { role: "navigation", icon: storefrontIcon.categories },
  category: { role: "navigation", icon: "📁" },
  languages: { role: "navigation", icon: storefrontIcon.language },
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
  orders: { role: "informational", icon: storefrontIcon.orders },
  order_detail: { role: "informational" },
  receipt_order: { role: "informational" },
  receipt_orders: { role: "informational" },
};

function button(text: string, callback: ChannelCallback, labelLimit = 40): TelegramInlineButton {
  const { icon, role, style = roleStyles[role] } = buttonAppearance[callback.action];
  return {
    text: truncateTelegramText(icon ? `${icon} ${text}` : text, labelLimit),
    callbackData: encodeChannelCallback(callback),
    ...(style ? { style } : {}),
  };
}

function commonRows(
  locale: "ar" | "en",
  revision: number,
  labels: ResolvedStorefrontLabels,
  includeOrders = true,
): TelegramKeyboard {
  const copy = channelBotCopy[locale];
  const orders = isolateStorefrontLabel(labels.orders, locale);
  const search = isolateStorefrontLabel(labels.search, locale);
  return [
    [
      button(copy.home, { action: "home", revision }),
      ...(includeOrders ? [button(orders, { action: "orders", revision })] : []),
      button(search, { action: "search", revision }),
    ],
    [button(copy.language, { action: "languages", revision })],
  ];
}

export function ordersLinkText(
  locale: "ar" | "en",
  overrides?: StorefrontLabelOverridesByLocale,
): string {
  const labels = resolveStorefrontLabels(overrides, locale);
  return hasStorefrontLabelOverride(overrides, locale, "orders")
    ? `${locale === "ar" ? "عرض" : "View"} ${isolateStorefrontLabel(labels.orders, locale)}`
    : channelBotCopy[locale].viewOrders;
}

export function productAvailability(item: BuyerCatalogItem, locale: "ar" | "en"): string {
  const copy = channelBotCopy[locale];
  if (item.saleEnabled === false) return locale === "ar" ? "البيع متوقف مؤقتًا" : "Sale temporarily paused";
  return item.inStock ? copy.inStock : copy.outOfStock;
}

const productChoiceLabelLimit = 64;

function productChoices(
  choices: { label: string; callback: ChannelCallback }[],
  locale: "ar" | "en",
) {
  const identity = choices.map(({ label }) => label.normalize("NFKC").toLowerCase());
  const rows: string[] = [];
  const keyboard: TelegramKeyboard = [];
  let numbered: TelegramInlineButton[] = [];
  for (const [index, { label, callback }] of choices.entries()) {
    if (label.length <= productChoiceLabelLimit && identity.indexOf(identity[index]) === identity.lastIndexOf(identity[index])) {
      if (numbered.length) keyboard.push(numbered);
      numbered = [];
      keyboard.push([button(label, callback, productChoiceLabelLimit)]);
    } else {
      const number = rows.length + 1;
      rows.push(`${number}. ${label}`);
      numbered.push(button(locale === "ar" ? `عرض ${number}` : `View ${number}`, callback));
      if (numbered.length === 3) {
        keyboard.push(numbered);
        numbered = [];
      }
    }
  }
  if (numbered.length) keyboard.push(numbered);
  return { rows, keyboard };
}

function catalogChoices(items: BuyerCatalogItem[], locale: "ar" | "en", revision: number) {
  return productChoices(items.map((item) => {
    const status = productAvailability(item, locale);
    const availability = item.inStock && item.saleEnabled !== false ? "" : ` · ${status}`;
    const name = productChoiceName(item.name);
    return {
      label: `${name} · ${formatProductPrice(item.priceMinor, locale)}${availability}`,
      callback: { action: "product", revision, id: item.id },
    };
  }), locale);
}

function productChoiceName(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

export function productCartStatus(
  quantity: number,
  locale: "ar" | "en",
  cartLabel?: string | null,
): string | null {
  if (!quantity) return null;
  if (cartLabel) {
    return locale === "ar"
      ? `${storefrontIcon.confirmed} في ${cartLabel}: ${quantity === 1 ? "قطعة واحدة" : quantity}`
      : `${storefrontIcon.confirmed} In your ${cartLabel}: ${quantity === 1 ? "1 item" : quantity}`;
  }
  if (locale === "ar") {
    return `${storefrontIcon.confirmed} في سلتك: ${quantity === 1 ? "قطعة واحدة" : quantity}`;
  }
  return `${storefrontIcon.confirmed} In your cart: ${quantity === 1 ? "1 item" : quantity}`;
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
    `${storefrontIcon.shipping} ${copy.shipping}: ${shippingFeeMinor === 0 ? copy.freeShipping : formatChannelPrice(shippingFeeMinor, locale)}`,
    `${storefrontIcon.total} ${copy.total}: ${formatChannelPrice(totalMinor, locale)}`,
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

const fulfillmentIcons = {
  pending: storefrontIcon.pending,
  accepted: storefrontIcon.confirmed,
  preparing: storefrontIcon.pending,
  shipped: storefrontIcon.shipping,
  delivered: storefrontIcon.confirmed,
  collected: storefrontIcon.confirmed,
  delivery_failed: storefrontIcon.attention,
  cancelled: storefrontIcon.cancelled,
  returned: storefrontIcon.back,
} satisfies Record<BuyerOrder["fulfillmentStatus"], string>;

const orderTimeZone = "Africa/Cairo";

function formatOrderDate(value: Date, locale: "ar" | "en", short = false): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    timeZone: orderTimeZone,
    ...(short ? { day: "numeric", month: "short" } : { dateStyle: "medium", timeStyle: "short" }),
  }).format(value);
}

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
  input: Parameters<typeof renderClassicView>[1],
): RenderedChannelView {
  const rendered = renderClassicView(view, input);
  if (view.kind === "product" || view.kind === "cart" || rendered.entities) return rendered;
  const content = rendered.kind === "text" ? rendered.text : rendered.caption;
  const first = content.split("\n", 1)[0];
  const icon = view.kind === "home" ? storefrontIcon.home
    : view.kind === "categories" ? storefrontIcon.categories
    : view.kind === "languages" ? storefrontIcon.language
    : view.kind === "checkout" ? view.step === "payment" ? storefrontIcon.payment
      : view.step === "address" || view.step === "zone" ? storefrontIcon.address : storefrontIcon.review
    : storefrontIcon.orders;
  const title = screenTitle(icon, first);
  const formatted = truncateTelegramText(title + content.slice(first.length), rendered.kind === "photo" ? 1_000 : 3_800);
  return {
    ...rendered,
    ...(rendered.kind === "text" ? { text: formatted } : { caption: formatted }),
    entities: boldTitle(formatted.split("\n", 1)[0]),
  };
}

function renderClassicView(
  view: ChannelView,
  input: {
    locale: "ar" | "en";
    revision: number;
    appOrigin: string;
    botUsername?: string | null;
    quantityWidgetEnabled?: boolean;
    productDetails?: boolean;
    availablePhotoIndexes?: readonly number[];
    conversationsEnabled?: boolean;
    storefrontLabelOverrides?: StorefrontLabelOverridesByLocale;
  },
): RenderedChannelView {
  const copy = channelBotCopy[input.locale];
  const arLocale = input.locale === "ar";
  const labels = resolveStorefrontLabels(input.storefrontLabelOverrides, input.locale);
  const label = (key: keyof ResolvedStorefrontLabels) => isolateStorefrontLabel(labels[key], input.locale);
  const cartTerm = label("cart");
  const cartCustomized = hasStorefrontLabelOverride(input.storefrontLabelOverrides, input.locale, "cart");
  const cartTitle = cartCustomized ? cartTerm : copy.cartTitle;
  const cartEditLabel = cartCustomized
    ? `${arLocale ? "تعديل" : "Edit"} ${cartTerm}`
    : arLocale ? "تعديل السلة" : "Edit cart";
  const cartButtonLabel = "cartCount" in view && view.cartCount > 0
    ? `${cartTerm} (${view.cartCount})`
    : cartTerm;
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
      if (view.hasMoreCategories) categoryRows.push([button(label("categories"), { action: "categories", revision })]);
    } else if (categoryButtons.length) {
      categoryRows.push([button(label("categories"), { action: "categories", revision })]);
    }
    const rows: Record<StorefrontAction, TelegramKeyboard> = {
      products: [[button(label("browse"), { action: "browse", revision })]],
      cart: [[button(cartButtonLabel, { action: "cart", revision })]],
      offers: view.hasOffers ? [[button(label("offers"), { action: "offers", revision })]] : [],
      categories: categoryRows,
      contact: view.contactUsername && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(view.contactUsername)
        ? [[{ text: input.locale === "ar" ? "💬 تواصل معنا" : "💬 Contact us", url: `https://t.me/${view.contactUsername}` }]] : [],
      orders: [[button(label("orders"), { action: "orders", revision })]],
      search: [[button(label("search"), { action: "search", revision })]],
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
    const categoriesLabel = label("categories");
    return {
      kind: "text",
      text: view.categories.length ? categoriesLabel : `${categoriesLabel}\n\n${copy.empty}`,
      keyboard: [
        ...view.categories.map((category) => [button(category.name, { action: "category", revision: input.revision, id: category.id })]),
        ...(navigation.length ? [navigation] : []),
        [button(label("browse"), { action: "browse", revision: input.revision })],
        [button(copy.home, { action: "home", revision: input.revision }),
          button(cartButtonLabel, { action: "cart", revision: input.revision })],
      ],
    };
  }

  if (view.kind === "results") {
    const ar = input.locale === "ar";
    const title = screenTitle(view.catalogKind === "search" ? storefrontIcon.search : storefrontIcon.products, view.title);
    const choices = catalogChoices(view.items, input.locale, input.revision);
    const lines = view.items.length
      ? [title, "", ar ? "اختر المنتج لعرض تفاصيله." : "Choose a product to see its details.",
          ar ? `الصفحة ${view.page ?? 1}` : `Page ${view.page ?? 1}`,
          ...(choices.rows.length ? ["", ...choices.rows] : [])]
      : [title, "", copy.empty];
    const keyboard = choices.keyboard;
    const navigation: ReturnType<typeof button>[] = [];
    if (view.hasPrevious) {
      navigation.push(button(copy.previous, { action: "previous", revision: input.revision }));
    }
    if (view.hasNext) {
      navigation.push(button(copy.next, { action: "next", revision: input.revision }));
    }
    if (navigation.length > 0) keyboard.push(navigation);
    keyboard.push([button(cartButtonLabel, { action: "cart", revision: input.revision })]);
    if (input.conversationsEnabled) {
      keyboard.push([{ text: `💬 ${label("askSeller")}`, callbackData: conversationEntry("store", input.revision) }]);
    }
    keyboard.push(...commonRows(input.locale, input.revision, labels));
    return {
      kind: "text",
      text: truncateTelegramText(lines.join("\n"), 3_800),
      keyboard,
      entities: boldTitle(title),
    };
  }

  if (view.kind === "cart") {
    const ask = { text: `💬 ${input.locale === "ar" ? "استفسر عن" : "Ask about"} ${cartTerm}`,
      callbackData: conversationEntry("cart", input.revision) };
    const resume = button(input.locale === "ar" ? "متابعة التسوق" : "Continue shopping", {
      action: "resume",
      revision: input.revision,
    });
    if (view.items.length === 0) {
      const title = screenTitle(storefrontIcon.cart, cartTitle);
      return {
        kind: "text",
        entities: boldTitle(title),
        text: `${title}\n\n${copy.cartEmpty}`,
        keyboard: [
          [resume],
          ...(input.conversationsEnabled ? [[ask]] : []),
          ...commonRows(input.locale, input.revision, labels),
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
    const entities: TelegramTextEntity[] = [];
    function line(value: string, bold = false) {
      if (text) text += "\n";
      if (bold) entities.push({ type: "bold", offset: text.length, length: value.length });
      text += value;
    }
    const heading = (item: typeof items[number], index: number) => `${start + index + 1}. ${item.name}`;

    line(screenTitle(view.editor ? storefrontIcon.edit : storefrontIcon.cart,
      selected ? `${ar ? "تعديل" : "Edit"} ${cartTerm}`
        : view.editor ? cartEditLabel : `${cartTitle} (${pieces})`), true);
    if (!selected && pageCount > 1) {
      line(ar ? `صفحة ${page + 1} من ${pageCount}` : `Page ${page + 1} of ${pageCount}`);
    }
    line("");
    const keyboard: TelegramKeyboard = [];
    if (view.editor && !selected) {
      line(ar ? "اختر الصنف الذي تريد تعديله." : "Choose an item to edit.");
      const choices = productChoices(items.map((item) => ({
        label: `${productChoiceName(item.name)} ×${item.quantity} · ${formatProductPrice(item.unitPriceMinor, locale)}`,
        callback: { action: "cart_select", revision, id: item.skuId },
      })), locale);
      for (const row of choices.rows) line(row);
      keyboard.push(...choices.keyboard);
    } else {
      for (const [index, item] of items.entries()) {
        if (selected && item !== selected) continue;
        if (!selected && index > 0) line(divider);
        line(truncateTelegramText(heading(item, index), 100), true);
        const amount = formatChannelPrice(item.lineTotalMinor, locale);
        line(item.quantity === 1
          ? `${ar ? "قطعة واحدة" : "1 unit"} · ${formatProductPrice(item.unitPriceMinor, locale)}`
          : `${item.quantity} × ${formatProductPrice(item.unitPriceMinor, locale)} = ${amount}`);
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
      line(`${storefrontIcon.shipping} ${copy.shipping}: ${ar ? "يُحسب عند إتمام الطلب" : "Calculated at checkout"}`);
    } else {
      line(`${storefrontIcon.shipping} ${copy.shipping}: ${shipping === 0 ? copy.freeShipping : formatChannelPrice(shipping, locale)}`);
      line(`${ar ? "\u200F" : ""}━━━━━━━━━━━━━━━━`);
      line(`${storefrontIcon.total} ${ar ? "الإجمالي للدفع" : "Total to pay"}: ${formatChannelPrice(view.subtotalMinor + shipping, locale)}`, true);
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
      if (!blocked) keyboard.push([button(label("checkoutStart"), { action: "checkout_start", revision })]);
      keyboard.push([button(cartEditLabel, { action: "cart_edit", revision }), resume]);
    }
    if (input.conversationsEnabled) {
      keyboard.push([ask]);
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
        text: `${view.step === "address" ? (input.locale === "ar" ? "عنوان التوصيل" : "Delivery address") : copy.checkoutTitle}\n\n${prompt}${current ? `\n\n${current}` : ""}`,
        keyboard: [
          [
            button(copy.back, { action: "back", revision: input.revision }),
            button(cartTerm, { action: "cart", revision: input.revision }),
            button(copy.home, { action: "home", revision: input.revision }),
          ],
        ],
      };
    }
    if (view.step === "payment") {
      const hasMethods = view.paymentMethods.length > 0;
      const lines = [
        copy.paymentChoiceTitle,
        ...(!hasMethods ? ["", copy.noCheckoutPayments] : []),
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
        button(cartTerm, { action: "cart", revision: input.revision }),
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
        button(cartTerm, { action: "cart", revision: input.revision }),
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
            button(cartTerm, { action: "cart", revision: input.revision }),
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
        button(cartTerm, { action: "cart", revision: input.revision }),
        button(copy.home, { action: "home", revision: input.revision }),
      ],
    ];
    return { kind: "text", text: truncateTelegramText(lines.join("\n"), 3_800), keyboard };
  }

  if (view.kind === "order_detail") {
    const { order, contactUsername } = view;
    const { locale, revision } = input;
    const ar = locale === "ar";
    const title = screenTitle(storefrontIcon.orders, ar ? "تفاصيل الطلب" : "Order details");
    const numberLabel = `${copy.orderNumberLabel}: `;
    const detailHeading = `${title}\n\n${numberLabel}`;
    const lines = [
      `${detailHeading}${order.orderNumber}`,
      `${ar ? "تاريخ الطلب" : "Order date"}: ${formatOrderDate(order.createdAt, locale)}`,
      `${copy.orderStatusLabel}: ${fulfillmentStatus(order, locale)}`,
      `${ar ? "حالة الدفع" : "Payment status"}: ${paymentStatus(order, locale)}`,
      "",
      ar ? "المنتجات" : "Items",
      ...order.lines.flatMap((line) => [
        ar ? line.nameAr : line.nameEn,
        `${line.quantity} × ${formatProductPrice(line.unitPriceMinor, locale)} = ${formatChannelPrice(line.lineTotalMinor, locale)}`,
      ]),
      "",
      ...summaryLines(order.subtotalMinor, order.shippingFeeMinor, order.totalMinor, locale),
      "",
      ar ? "مسار الطلب" : "Order progress",
      ...renderOrderProgress(order, locale),
      `${ar ? "آخر تحديث" : "Last updated"}: ${formatOrderDate(order.updatedAt, locale)}`,
    ];
    if (order.carrier) lines.push(`${ar ? "شركة الشحن" : "Carrier"}: ${order.carrier}`);
    if (order.trackingNumber) lines.push(`${ar ? "رقم التتبع" : "Tracking number"}: ${order.trackingNumber}`);
    const keyboard: TelegramKeyboard = [];
    if (input.conversationsEnabled) {
      keyboard.push([{
        text: `${storefrontIcon.support} ${ar ? "استفسر عن هذا الطلب" : "Ask about this order"}`,
        callbackData: conversationEntry("order", revision),
      }]);
    } else if (contactUsername && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(contactUsername)) {
      const draft = ar ? `مرحبًا، أود الاستفسار عن الطلب ${order.orderNumber}.`
        : `Hello, I have a question about order ${order.orderNumber}.`;
      const query = new URLSearchParams({ text: draft });
      keyboard.push([{
        text: `${storefrontIcon.support} ${ar ? "استفسر عن هذا الطلب" : "Ask about this order"}`,
        url: `https://t.me/${contactUsername}?${query}`,
      }]);
    }
    keyboard.push(
      [button(ar ? "تحديث الحالة" : "Refresh status", { action: "order_detail", revision, id: order.id })],
      [
        button(label("orders"), { action: "orders", revision }),
        button(copy.home, { action: "home", revision }),
      ],
    );
    return {
      kind: "text",
      text: lines.join("\n"),
      entities: [...boldTitle(title), { type: "code", offset: detailHeading.length, length: order.orderNumber.length }],
      keyboard,
    };
  }

  if (view.kind === "orders") {
    const { locale, revision } = input;
    const ar = locale === "ar";
    const title = screenTitle(storefrontIcon.orders, label("orders"));
    const hint = ar ? "اختر طلبًا لعرض تفاصيله." : "Choose an order to see its details.";
    const keyboard: TelegramKeyboard = view.items.map((order) => [
      button(
        `${fulfillmentIcons[order.fulfillmentStatus]} ${ar ? `\u2066${order.orderNumber}\u2069` : order.orderNumber} · ${formatOrderDate(order.createdAt, locale, true)}`,
        { action: "order_detail", revision, id: order.id },
      ),
    ]);
    const navigation: TelegramInlineButton[] = [];
    if (view.hasPrevious) {
      navigation.push(button(ar ? "الطلبات الأحدث" : "Newer orders", { action: "orders_previous", revision }));
    }
    if (view.hasNext) {
      navigation.push(button(ar ? "الطلبات الأقدم" : "Older orders", { action: "orders_next", revision }));
    }
    if (navigation.length > 0) keyboard.push(ar ? navigation : navigation.reverse());
    keyboard.push(...commonRows(locale, revision, labels, false));
    return {
      kind: "text",
      text: `${title}\n\n${view.items.length ? hint : copy.noOrders}`,
      entities: boldTitle(title),
      keyboard,
    };
  }

  const product = view.product;
  const ar = input.locale === "ar";
  const { revision } = input;
  const price = `${storefrontIcon.price} ${ar ? "السعر" : "Price"}: ${formatChannelPrice(product.priceMinor, input.locale)}`;
  const inStock = product.inStock && product.availableQuantity !== 0;
  const status = [productAvailability({ ...product, inStock }, input.locale)];
  const divider = ar ? "\u200F────────────────" : "────────────────";
  const cartStatus = productCartStatus(view.cartQuantity, input.locale, cartCustomized ? cartTerm : null);
  const cartSection = cartStatus ? ["", divider, cartStatus] : [];
  const entities: TelegramTextEntity[] = [
    { type: "bold", offset: 0, length: product.name.length },
    { type: "bold", offset: product.name.length + 1, length: price.length },
  ];
  const cartAction = cartCustomized
    ? view.cartQuantity > 0
      ? (ar ? `متابعة إلى ${cartTerm}` : `Continue to ${cartTerm}`)
      : (ar ? `عرض ${cartTerm}` : `View ${cartTerm}`)
    : view.cartQuantity > 0
      ? (ar ? "متابعة إلى السلة" : "Continue to cart")
      : (ar ? "عرض السلة" : "View cart");
  const cartButton = button(`${cartAction} (${view.cartCount})`, { action: "cart", revision });
  const cart = view.cartQuantity > 0 ? { ...cartButton, style: "success" as const } : cartButton;
  if (input.productDetails) {
    const detailTitle = screenTitle(storefrontIcon.products, label("productDetails"));
    const detailPrefix = `${detailTitle}\n\n`;
    return {
      kind: "text",
      text: [detailTitle, "", product.name, price, ...status, ...cartSection, "", product.description].join("\n"),
      entities: [
        ...boldTitle(detailTitle),
        { type: "bold", offset: detailPrefix.length, length: product.name.length },
        { type: "bold", offset: detailPrefix.length + product.name.length + 1, length: price.length },
      ],
      keyboard: [
        [button(ar ? "العودة للمنتج" : "Back to product", { action: "product_compact", revision })],
        [cart, button(copy.home, { action: "home", revision })],
      ],
    };
  }

  const keyboard: TelegramKeyboard = [];
  if (inStock && view.cartQuantity === 0) {
    keyboard.push([button(label("addToCart"), { action: "add_to_cart", revision, id: product.id })]);
  }
  keyboard.push([cart]);
  if (view.cartQuantity > 0) {
    const quantity = view.cartQuantity;
    const target = product.saleEnabled === false ? 0 : quantity - 1;
    const removeFromCart = cartCustomized
      ? `${ar ? "حذف من" : "Remove from"} ${cartTerm}`
      : ar ? "حذف من السلة" : "Remove from cart";
    const decrement = button(target === 0
      ? `${storefrontIcon.remove} ${removeFromCart}`
      : ar ? "قلل قطعة −" : "Remove one −", {
      action: "qty", revision, id: product.skuId, quantity: target,
    });
    const quantityLimit = Math.min(product.availableQuantity ?? CART_QUANTITY_MAX, CART_QUANTITY_MAX);
    const canIncrease = inStock && quantity < quantityLimit;
    keyboard.push([...(canIncrease ? [
      button(ar ? "أضف قطعة +" : "Add one +", { action: "qty", revision, id: product.skuId, quantity: quantity + 1 }),
    ] : []), target === 0 ? { ...decrement, style: "danger" } : decrement]);
  }

  if (inStock && input.quantityWidgetEnabled) {
    keyboard.push([button(ar ? "اختيار الكمية" : "Choose quantity", { action: "quantity", revision })]);
  }

  const gallery = view.imageMediaIds ?? (product.imageMediaId ? [product.imageMediaId] : []);
  const available = input.availablePhotoIndexes ?? gallery.map((_, index) => index);
  const position = Math.max(0, available.indexOf(view.photoIndex ?? 0));
  const photoId = gallery[available[position]];
  if (photoId && available.length > 1) {
    const count = available.length;
    const previous = available[(position + count - 1) % count];
    const next = available[(position + 1) % count];
    const left = button(ar ? "‹ الصورة السابقة" : "‹ Next photo", {
      action: "gallery", index: ar ? previous : next, revision,
    });
    const right = button(ar ? "الصورة التالية ›" : "Previous photo ›", {
      action: "gallery", index: ar ? next : previous, revision,
    });
    keyboard.unshift([left, right]);
  }
  const preview = productDescriptionPreview(product.description);
  if (preview !== product.description.trim()) {
    keyboard.push([button(label("fullDescription"), { action: "product_details", revision })]);
  }
  const contact = [button(label("askSeller"), { action: "ask_seller", revision })];
  if (input.botUsername && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(input.botUsername)) {
    const productUrl = `https://t.me/${input.botUsername}?start=p_${product.id}`;
    const shareQuery = new URLSearchParams({ url: productUrl, text: product.name });
    contact.push({ text: ar ? "مشاركة المنتج" : "Share product", url: `https://t.me/share/url?${shareQuery}` });
  }
  keyboard.push(
    contact,
    [button(copy.back, { action: "back", revision }), button(copy.home, { action: "home", revision })],
    [button(copy.language, { action: "languages", revision })],
  );
  const text = [product.name, price, ...status, ...(preview ? ["", preview] : []), ...cartSection].join("\n");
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
  input: { locale: "ar" | "en"; revision: number; storefrontLabelOverrides?: StorefrontLabelOverridesByLocale },
): RenderedReceipt {
  const copy = channelBotCopy[input.locale];
  const title = screenTitle(storefrontIcon.payment, copy.walletInstructionsTitle);
  const lines = [
    title,
    copy.receiptTitle,
    "",
    `${copy.walletOrderNumber}: ${order.orderNumber}`,
    `${storefrontIcon.payment} ${copy.walletAmount}: ${formatChannelPrice(order.totalMinor, input.locale)}`,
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
    entities: boldTitle(title),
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
        button(ordersLinkText(input.locale, input.storefrontLabelOverrides), { action: "receipt_orders", revision: input.revision }),
        button(copy.home, { action: "receipt_home", revision: input.revision }),
      ],
    ],
  };
}

export function renderPaymentAcknowledgement(
  order: BuyerOrder,
  evidence: ManualPaymentEvidence,
  input: { locale: "ar" | "en"; revision: number; storefrontLabelOverrides?: StorefrontLabelOverridesByLocale },
): RenderedReceipt {
  const copy = channelBotCopy[input.locale];
  const title = screenTitle(storefrontIcon.confirmed, copy.paymentAckTitle);
  const lines = [
    title,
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
    entities: boldTitle(title),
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
        button(ordersLinkText(input.locale, input.storefrontLabelOverrides), {
          action: "receipt_orders",
          revision: input.revision,
        }),
      ],
    ],
  };
}

export function renderReceipt(
  order: BuyerOrder,
  input: { locale: "ar" | "en"; revision: number; storefrontLabelOverrides?: StorefrontLabelOverridesByLocale },
): RenderedReceipt {
  const copy = channelBotCopy[input.locale];
  const status = paymentStatus(order, input.locale);
  const title = screenTitle(storefrontIcon.confirmed, copy.receiptTitle);
  return {
    entities: boldTitle(title),
    text: `${title}\n\n${copy.receiptBody(
      order.orderNumber,
      formatChannelPrice(order.totalMinor, input.locale),
      status,
    )}`,
    keyboard: [
      [button(input.locale === "ar" ? "متابعة الطلب" : "Track order", {
        action: "receipt_order", revision: input.revision, id: order.id,
      })],
      [
        button(ordersLinkText(input.locale, input.storefrontLabelOverrides), { action: "receipt_orders", revision: input.revision }),
        button(copy.home, { action: "receipt_home", revision: input.revision }),
      ],
    ],
  };
}

export function renderQuantityNavigation(
  cartCount: number,
  locale: "ar" | "en",
  revision: number,
  cartLabel?: string | null,
): TelegramKeyboard {
  const copy = channelBotCopy[locale];
  const cart = cartLabel ?? copy.cart;
  return [
    [button(copy.back, { action: "quantity_back", revision }),
      button(cartCount ? `${cart} (${cartCount})` : cart, { action: "cart", revision })],
  ];
}
