import type { BuyerCatalogItem } from "../catalog";
import type { TelegramKeyboard } from "./telegram-provider";
import type { ChannelView } from "./view-models";
import { channelBotCopy, formatChannelPrice } from "./copy";
import { encodeChannelCallback, type ChannelCallback } from "./validation";

export type RenderedChannelView =
  | { kind: "text"; text: string; keyboard: TelegramKeyboard }
  | { kind: "photo"; photoUrl: string; caption: string; keyboard: TelegramKeyboard };

function truncate(value: string, maximum: number): string {
  if (value.length <= maximum) return value;
  return `${value.slice(0, Math.max(0, maximum - 1))}…`;
}

function button(text: string, callback: ChannelCallback) {
  return { text: truncate(text, 40), callbackData: encodeChannelCallback(callback) };
}

function commonRows(locale: "ar" | "en", revision: number): TelegramKeyboard {
  const copy = channelBotCopy[locale];
  return [
    [
      button(copy.home, { action: "home", revision }),
      button(copy.search, { action: "search", revision }),
      button(copy.language, { action: "locale", revision, locale: locale === "ar" ? "en" : "ar" }),
    ],
  ];
}

function itemLine(item: BuyerCatalogItem, locale: "ar" | "en"): string {
  const copy = channelBotCopy[locale];
  const stock = item.inStock ? copy.inStock : copy.outOfStock;
  return `• ${item.name} — ${formatChannelPrice(item.priceMinor, locale)} (${stock})`;
}

export function renderChannelView(
  view: ChannelView,
  input: { locale: "ar" | "en"; revision: number; appOrigin: string },
): RenderedChannelView {
  const copy = channelBotCopy[input.locale];
  if (view.kind === "home") {
    const lines = [view.storeName];
    if (view.greeting) lines.push("", view.greeting);
    if (view.categories.length > 0) {
      lines.push("", copy.categories, ...view.categories.map((category) => `• ${category.name}`));
    }
    lines.push("", copy.browse);
    const keyboard: TelegramKeyboard = [];
    const categoryButtons = view.categories.map((category) =>
      button(category.name, { action: "category", revision: input.revision, id: category.id }),
    );
    for (let index = 0; index < categoryButtons.length; index += 2) {
      keyboard.push(categoryButtons.slice(index, index + 2));
    }
    keyboard.push([button(copy.browse, { action: "browse", revision: input.revision })]);
    keyboard.push(...commonRows(input.locale, input.revision));
    return {
      kind: "text",
      text: truncate(lines.join("\n"), 3_800),
      keyboard,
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
    keyboard.push(...commonRows(input.locale, input.revision));
    return {
      kind: "text",
      text: truncate(lines.join("\n"), 3_800),
      keyboard,
    };
  }

  const product = view.product;
  const lines = [product.name, "", product.category.name];
  if (product.description) lines.push("", product.description);
  lines.push("", formatChannelPrice(product.priceMinor, input.locale), product.inStock ? copy.inStock : copy.outOfStock);
  const keyboard: TelegramKeyboard = [
    [
      button(copy.askSeller, { action: "ask_seller", revision: input.revision }),
      button(copy.back, { action: "back", revision: input.revision }),
    ],
    ...commonRows(input.locale, input.revision),
  ];
  if (product.imageMediaId) {
    const photoUrl = `${input.appOrigin}/api/media/${product.imageMediaId}`;
    return {
      kind: "photo",
      photoUrl,
      caption: truncate(lines.join("\n"), 1_000),
      keyboard,
    };
  }
  return { kind: "text", text: truncate(lines.join("\n"), 3_800), keyboard };
}
