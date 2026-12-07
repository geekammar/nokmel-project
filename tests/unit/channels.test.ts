import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import type { BuyerCatalogItem } from "../../src/modules/catalog";
import { formatChannelPrice } from "../../src/modules/channels/copy";
import { createTelegramProvider } from "../../src/modules/channels/telegram-api";
import { renderChannelView } from "../../src/modules/channels/render-telegram";
import { storefrontPresentation } from "../../src/modules/channels/storefront-presentation";
import {
  decryptChannelSecret,
  encryptChannelSecret,
  generateChannelSecret,
  hashChannelSecret,
  verifyChannelSecret,
} from "../../src/modules/channels/secret-box";
import {
  assertAppOrigin,
  assertBotToken,
  assertSellerQuestion,
  decodeChannelCallback,
  encodeChannelCallback,
} from "../../src/modules/channels/validation";
import {
  parseLanguageCommand,
  parseStartCommand,
  parseTelegramUpdate,
} from "../../src/modules/channels/telegram-update";

const previousKey = process.env.CHANNEL_SECRET_KEY;

beforeAll(() => {
  process.env.CHANNEL_SECRET_KEY = Buffer.alloc(32, 3).toString("base64");
});

afterAll(() => {
  if (previousKey === undefined) delete process.env.CHANNEL_SECRET_KEY;
  else process.env.CHANNEL_SECRET_KEY = previousKey;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("adaptive presentation", () => {
  const eligible = { merchantMode: "smart", buyerClassic: false, botId: "900001", recoveryReady: true } as const;

  test.each([
    ["merchant Classic", { merchantMode: "classic" } as const],
    ["buyer Classic", { buyerClassic: true }],
    ["unknown bot", { botId: null }],
    ["outside the pilot", { botId: "900002" }],
    ["unconfirmed menu", { recoveryReady: false }],
  ])("%s takes precedence over both enabled surface flags", (_label, override) => {
    vi.stubEnv("TELEGRAM_STOREFRONT_PILOT_BOT_IDS", "900001");
    vi.stubEnv("TELEGRAM_RICH_STOREFRONT_ENABLED", "true");
    vi.stubEnv("TELEGRAM_QUANTITY_WIDGET_ENABLED", "true");
    expect(storefrontPresentation(eligible)).toEqual({ rich: true, widget: true });
    expect(storefrontPresentation({ ...eligible, ...override })).toEqual({ rich: false, widget: false });
  });

  test("both the pilot and the individual surface must be enabled", () => {
    vi.stubEnv("TELEGRAM_STOREFRONT_PILOT_BOT_IDS", "");
    vi.stubEnv("TELEGRAM_RICH_STOREFRONT_ENABLED", "true");
    vi.stubEnv("TELEGRAM_QUANTITY_WIDGET_ENABLED", "true");
    expect(storefrontPresentation(eligible)).toEqual({ rich: false, widget: false });
    vi.stubEnv("TELEGRAM_STOREFRONT_PILOT_BOT_IDS", "900001");
    vi.stubEnv("TELEGRAM_QUANTITY_WIDGET_ENABLED", "false");
    expect(storefrontPresentation(eligible)).toEqual({ rich: true, widget: false });
  });

  test("registers commands through the standard private-chat menu", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true, result: true }));
    const commands = [{ command: "simple", description: "استعادة العرض الكلاسيكي" }];
    await createTelegramProvider().setPrivateCommands!({ token: "fixture", languageCode: "ar", commands });
    expect(fetch.mock.calls[0][0]).toMatch(/\/setMyCommands$/);
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual({
      language_code: "ar", scope: { type: "all_private_chats" }, commands,
    });
  });

  test("only explicit Telegram rejection allows a Rich fallback", async () => {
    const fetch = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ ok: false, description: "Unsupported rich content" }, { status: 400 }))
      .mockRejectedValueOnce(new DOMException("Timeout", "TimeoutError"))
      .mockResolvedValueOnce(Response.json({}, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ ok: false }, { status: 502 }))
      .mockResolvedValueOnce(Response.json({ ok: true, result: {} }));
    const provider = createTelegramProvider();
    const send = () => provider.sendRichMessage!({ token: "fixture", chatId: "1", html: "<b>Tea</b>", keyboard: [] });
    await expect(send()).rejects.toMatchObject({ code: "rich_rejected" });
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(send()).rejects.toMatchObject({ code: "ambiguous" });
    }
    expect(fetch).toHaveBeenCalledTimes(5);
  });
});

const product: BuyerCatalogItem = {
  id: "11111111-1111-4111-8111-111111111111",
  skuId: "44444444-4444-4444-8444-444444444444",
  slug: "tea",
  name: "Tea",
  description: "Fresh tea",
  category: {
    id: "22222222-2222-4222-8222-222222222222",
    slug: "drinks",
    name: "Drinks",
  },
  priceMinor: 12_500,
  inStock: true,
  imageMediaId: "33333333-3333-4333-8333-333333333333",
};

describe("channel input validation", () => {
  test("round-trips bounded callback data and rejects stale shapes", () => {
    const callbacks = [
      { action: "home" as const, revision: 12 },
      { action: "locale" as const, revision: 12, locale: "en" as const },
      { action: "category" as const, revision: 12, id: product.category.id },
      { action: "product" as const, revision: 12, id: product.id },
      { action: "next" as const, revision: 12 },
      { action: "cart" as const, revision: 12 },
      { action: "orders" as const, revision: 12 },
      { action: "receipt_home" as const, revision: 12 },
      { action: "receipt_orders" as const, revision: 12 },
      { action: "add_to_cart" as const, revision: 12, id: product.id },
      { action: "qty" as const, revision: 12, id: product.skuId, quantity: 2 },
      {
        action: "checkout_edit" as const,
        revision: 12,
        field: "address" as const,
      },
      { action: "zone" as const, revision: 12, id: product.category.id },
      {
        action: "payment_method" as const,
        revision: 12,
        method: "manual_wallet" as const,
      },
      { action: "pay_start" as const, revision: 12, id: product.id },
      {
        action: "confirm_cod" as const,
        revision: 12,
        key: "A".repeat(24),
        version: 3,
      },
    ];
    for (const callback of callbacks) {
      const encoded = encodeChannelCallback(callback);
      expect(encoded.length).toBeLessThanOrEqual(64);
      expect(decodeChannelCallback(encoded)).toEqual(callback);
    }
    expect(decodeChannelCallback("h:12:extra")).toBeNull();
    expect(decodeChannelCallback("x:12")).toBeNull();
    expect(decodeChannelCallback(`f:12:${"A".repeat(23)}:2`)).toBeNull();
    expect(decodeChannelCallback("x".repeat(65))).toBeNull();
  });

  test("validates tokens, usernames, questions and origins", () => {
    expect(assertBotToken("10001:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toContain(":");
    expect(() => assertBotToken("not-a-token")).toThrow();
    expect(assertSellerQuestion("  Is this available?\n")).toBe("Is this available?");
    expect(() => assertSellerQuestion("")).toThrow();
    expect(assertAppOrigin("https://nokmel.test")).toBe("https://nokmel.test");
    expect(assertAppOrigin("http://localhost:3000")).toBe("http://localhost:3000");
    expect(() => assertAppOrigin("http://example.com")).toThrow();
  });

  test("parses only bounded, private-shaped Telegram payloads", () => {
    const update = parseTelegramUpdate(
      JSON.stringify({
        update_id: 5,
        message: {
          message_id: 9,
          chat: { id: 77, type: "private" },
          from: { id: 77, is_bot: false, username: "buyer_one", first_name: "Buyer" },
          text: "/start",
        },
      }),
    );
    expect(update.updateId).toBe(5);
    expect(update.message?.chat.type).toBe("private");
    const photo = parseTelegramUpdate(
      JSON.stringify({
        update_id: 6,
        message: {
          message_id: 10,
          chat: { id: 77, type: "private" },
          from: { id: 77, is_bot: false, username: "buyer_one", first_name: "Buyer" },
          photo: [
            { file_id: "small-file" },
            { file_id: "large-file" },
          ],
        },
      }),
    );
    expect(photo.message?.mediaKind).toBe("photo");
    expect(photo.message?.fileId).toBe("large-file");
    expect(() => parseTelegramUpdate("{bad")).toThrow();
    expect(() => parseTelegramUpdate(JSON.stringify({ update_id: 1, message: { message_id: 1, text: "x".repeat(4_097) } }))).toThrow();
    expect(parseStartCommand("/start")).toEqual({ token: "" });
    expect(parseStartCommand("/start " + "a".repeat(43))).toEqual({ token: "a".repeat(43) });
    expect(parseLanguageCommand("/lang ar")).toBe("ar");
    expect(parseLanguageCommand("/lang")).toBeNull();
  });
});

describe("channel secret handling", () => {
  test("encrypts at rest and verifies only the matching secret", () => {
    const secret = generateChannelSecret();
    const encrypted = encryptChannelSecret(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptChannelSecret(encrypted)).toBe(secret);
    const hash = hashChannelSecret(secret);
    expect(verifyChannelSecret(secret, hash)).toBe(true);
    expect(verifyChannelSecret("another-value", hash)).toBe(false);
    expect(() => decryptChannelSecret("v1.bad.bad.bad")).toThrow();
  });

  test("requires a 32-byte configured key", () => {
    const current = process.env.CHANNEL_SECRET_KEY;
    delete process.env.CHANNEL_SECRET_KEY;
    try {
      expect(() => encryptChannelSecret("value")).toThrow();
    } finally {
      process.env.CHANNEL_SECRET_KEY = current;
    }
  });
});

describe("channel-owned renderers", () => {
  test.each([
    [0, "0"],
    [30, "0.3"],
    [105, "1.05"],
    [12_550, "125.5"],
    [320_000, "3,200"],
    [320_075, "3,200.75"],
  ])("formats %i minor units without redundant zeros", (minor, amount) => {
    expect(formatChannelPrice(minor, "en")).toBe(`\u2066${amount} EGP\u2069`);
    expect(formatChannelPrice(minor, "ar")).toBe(`\u2066${amount} ج.م\u2069`);
  });

  test("renders home, results and product views without channel IDs leaking into commerce", () => {
    const home = renderChannelView(
      {
        kind: "home",
        storeName: "Store",
        greeting: "Welcome",
        coverMediaId: null,
        cartCount: 3,
        hiddenEntries: ["search"],
        categories: [{ id: product.category.id, name: "Drinks" }],
      },
      { locale: "en", revision: 3, appOrigin: "https://nokmel.test" },
    );
    expect(home.kind).toBe("text");
    expect(home.keyboard[0]?.map((button) => button.text)).toEqual(["🛍️ All products"]);
    expect(home.keyboard[1]?.[0]?.callbackData).toBe("g:3");
    expect(home.keyboard[1]?.[0]?.text).toContain("(3)");
    expect(home.keyboard.flat().some((button) => button.callbackData === "s:3")).toBe(false);
    expect(home.keyboard.every((row) => row.length > 0)).toBe(true);

    const results = renderChannelView(
      {
        kind: "results",
        cartCount: 4,
        title: "Products",
        items: [product],
        hasPrevious: false,
        hasNext: true,
      },
      { locale: "ar", revision: 4, appOrigin: "https://nokmel.test" },
    );
    expect(results.kind).toBe("text");
    if (results.kind === "text") {
      expect(results.text).not.toContain("Tea");
      expect(results.text).toContain("【 🛍️ Products 】");
      expect(results.keyboard[0]).toEqual([{ text: "Tea · 🏷️ \u2066125 ج.م\u2069", callbackData: `p:4:${product.id}` }]);
      const longName = "Very long mixed title شاي 2026 with details in an extra large package size SKU 0007";
      const fallback = renderChannelView({
        kind: "results", title: "Products", cartCount: 0, hasPrevious: false, hasNext: false,
        items: [{ ...product, name: longName }],
      }, { locale: "en", revision: 4, appOrigin: "https://nokmel.test" });
      expect(fallback).toMatchObject({ text: expect.stringContaining(`1. ${longName} · 🏷️ \u2066125 EGP\u2069`) });
      expect(fallback.keyboard[0]).toEqual([{ text: "View 1", callbackData: `p:4:${product.id}` }]);
    }
    expect(results.keyboard.flat().some((button) => button.text === "التالي")).toBe(true);

    expect(results.keyboard.flat().find((button) => button.callbackData === "g:4")?.text).toContain("(4)");

    const photo = renderChannelView(
      { kind: "product", product, cartQuantity: 0, cartCount: 4 },
      { locale: "en", revision: 5, appOrigin: "https://nokmel.test", botUsername: "ShopExampleBot" },
    );
    expect(photo.kind).toBe("photo");
    if (photo.kind === "photo") {
      const share = photo.keyboard.flat().find((button) => button.text === "Share product");
      expect(share?.url && new URL(share.url).searchParams.get("url")).toBe(
        `https://t.me/ShopExampleBot?start=p_${product.id}`,
      );
      expect(photo.photoUrl).toBe(`https://nokmel.test/api/media/${product.imageMediaId}`);
      expect(photo.keyboard.flat()).toEqual(expect.arrayContaining([
        { text: "🛒 Add to your cart", callbackData: `t:5:${product.id}`, style: "success" },
        { text: "🛒 View cart (4)", callbackData: "g:5", style: "primary" },
        { text: "💬 Ask seller", callbackData: "a:5" },
        { text: "Back", callbackData: "k:5" },
        { text: "🌐 Languages", callbackData: "ls:5" },
      ]));
    }
  });

  test("separates the cart summary from item controls and shows the final total only with known shipping", () => {
    const item = {
      skuId: product.skuId,
      productId: product.id,
      name: "شاي 🍵 Tea",
      unitPriceMinor: 160_025,
      quantity: 2,
      lineTotalMinor: 320_050,
      availableQuantity: null,
    };
    const input = { locale: "ar", revision: 9, appOrigin: "https://nokmel.test" } as const;
    const view = { kind: "cart", subtotalMinor: 320_050, currency: "EGP" } as const;
    const cart = renderChannelView({ ...view, items: [item] }, input);
    if (cart.kind !== "text") throw new Error("Expected a text cart.");
    expect(cart.text).toContain("2 × 🏷️ \u20661,600.25 ج.م\u2069 = \u20663,200.5 ج.م\u2069");
    expect(cart.text).toContain("مجموع المنتجات: \u20663,200.5 ج.م\u2069");
    expect(cart.text).toContain("يُحسب عند إتمام الطلب");
    expect(cart.text).not.toContain("الإجمالي للدفع");
    expect(cart.entities?.map(({ offset, length }) => cart.text.slice(offset, offset + length)))
      .toEqual(["【 🛒 سلة الطلب (2) 】", "1. شاي 🍵 Tea", "ملخص السلة"]);
    expect(cart.keyboard).toEqual([
      [{ text: "✅ إتمام الطلب", callbackData: "o:9", style: "success" }],
      [
        { text: "تعديل السلة", callbackData: "ge:9" },
        { text: "متابعة التسوق", callbackData: "rs:9" },
      ],
    ]);

    const knownShipping = renderChannelView({ ...view, items: [item], shippingFeeMinor: 5000 }, input);
    const secondItem = { ...item, skuId: "f8ca5465-8a26-4a45-a93f-71793335f963", name: "Mint Tea" };
    const arabicCart = renderChannelView({ ...view, items: [item, secondItem] }, input);
    expect(arabicCart).toMatchObject({
      text: expect.stringContaining("\n\u200F────────────────\n2. Mint Tea"),
    });
    expect(cart.text).toContain("\n\u200F────────────────\nملخص السلة");

    const englishCart = renderChannelView({ ...view, items: [item, secondItem] }, { ...input, locale: "en" });
    expect(englishCart).toMatchObject({
      text: expect.stringContaining("\n────────────────\n2. Mint Tea"),
    });
    expect(knownShipping).toMatchObject({ text: expect.stringContaining("\n\u200F━━━━━━━━━━━━━━━━\n💰 الإجمالي للدفع: \u20663,250.5 ج.م\u2069") });

    const single = { ...item, quantity: 1, lineTotalMinor: item.unitPriceMinor };
    const freeShipping = renderChannelView({ ...view, items: [single], subtotalMinor: single.lineTotalMinor, shippingFeeMinor: 0 }, input);
    expect(freeShipping).toMatchObject({ text: expect.stringContaining("قطعة واحدة · 🏷️ \u20661,600.25 ج.م\u2069") });
    expect(freeShipping).toMatchObject({ text: expect.not.stringContaining("1 ×") });
    expect(freeShipping).toMatchObject({ text: expect.stringContaining("الإجمالي للدفع: \u20661,600.25 ج.م\u2069") });

    const picker = renderChannelView({ ...view, items: [item], editor: { skuId: null } }, input);
    expect(picker.keyboard.flat()).toEqual([
      { text: "شاي 🍵 Tea ×2 · 🏷️ \u20661,600.25 ج.م\u2069", callbackData: `gs:9:${item.skuId}` },
      { text: "تم", callbackData: "gd:9" },
    ]);
    const editor = renderChannelView({ ...view, items: [item], editor: { skuId: item.skuId } }, input);
    expect(editor.keyboard[0]).toEqual([
      { text: "−", callbackData: `q:9:${item.skuId}:1` },
      { text: "+", callbackData: `q:9:${item.skuId}:3` },
      { text: "🗑️ إزالة", callbackData: `r:9:${item.skuId}`, style: "danger" },
    ]);
    const shortStock = { ...item, availableQuantity: 1 };
    const blocked = renderChannelView({ ...view, items: [shortStock] }, input);
    expect(blocked.keyboard.flat().map((entry) => entry.callbackData)).not.toContain("o:9");
    const shortStockEditor = renderChannelView({ ...view, items: [shortStock], editor: { skuId: item.skuId } }, input);
    expect(shortStockEditor.keyboard[0]).toEqual([editor.keyboard[0][0], editor.keyboard[0][2]]);
  });
});

test.each([
  { locale: "ar", currency: "ج.م", fallback: "عرض 1" },
  { locale: "en", currency: "EGP", fallback: "View 1" },
] as const)("edit cart uses named product buttons and isolates long-name fallback ($locale)", ({ locale, currency, fallback }) => {
  const first = {
    skuId: product.skuId,
    productId: product.id,
    name: "منتج QA-MEDIA-01 التجريبي",
    unitPriceMinor: 19_900,
    quantity: 1,
    lineTotalMinor: 19_900,
    availableQuantity: null,
  };
  const second = {
    ...first,
    skuId: "f8ca5465-8a26-4a45-a93f-71793335f963",
    name: "باكارا روج 540",
    unitPriceMinor: 350_000,
    lineTotalMinor: 350_000,
  };
  const long = {
    ...first,
    skuId: "9f39cf43-00b9-4d43-be4a-e667d36dd7f7",
    name: "Extra large collector edition with a mixed Arabic name مجموعة خاصة 2026",
  };
  const view = renderChannelView({
    kind: "cart", items: [first, long, second], subtotalMinor: 389_800,
    currency: "EGP", editor: { skuId: null },
  }, { locale, revision: 9, appOrigin: "https://nokmel.test" });
  if (view.kind !== "text") throw new Error("Expected a text cart.");
  expect(view.text).not.toContain(first.name);
  expect(view.text).not.toContain(second.name);
  expect(view.text).toContain(`1. ${long.name} ×1 · 🏷️ \u2066199 ${currency}\u2069`);
  expect(view.keyboard.slice(0, 3)).toEqual([
    [{ text: `${first.name} ×1 · 🏷️ \u2066199 ${currency}\u2069`, callbackData: `gs:9:${first.skuId}` }],
    [{ text: fallback, callbackData: `gs:9:${long.skuId}` }],
    [{ text: `${second.name} ×1 · 🏷️ \u20663,500 ${currency}\u2069`, callbackData: `gs:9:${second.skuId}` }],
  ]);
});

const mixedTitle = "شاي 🍵 <Tea>";
const groupedPrice = "🏷️ السعر: \u20663,200.75 ج.م\u2069";
const productEntities = [
  { type: "bold", offset: 0, length: mixedTitle.length },
  { type: "bold", offset: mixedTitle.length + 1, length: groupedPrice.length },
];

test("sends and edits a no-image product with two native text spans", async () => {
  const rendered = renderChannelView({
    kind: "product",
    product: { ...product, name: mixedTitle, imageMediaId: null, inStock: false, priceMinor: 320_075 },
    cartQuantity: 0,
    cartCount: 0,
  }, { locale: "ar", revision: 5, appOrigin: "https://nokmel.test", quantityWidgetEnabled: true });
  if (rendered.kind !== "text") throw new Error("Expected a text product.");
  expect(rendered.text).toBe(`${mixedTitle}\n${groupedPrice}\nغير متوفر\n\nFresh tea`);
  expect(rendered.entities).toEqual(productEntities);
  const actionData = rendered.keyboard.flat().map((button) => button.callbackData);
  expect(actionData).not.toContain(`t:5:${product.id}`);
  expect(actionData).not.toContain("qw:5");
  expect(actionData).toContain("g:5");

  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ ok: true, result: { message_id: 9 } }),
  );
  try {
    const provider = createTelegramProvider();
    const input = { token: "fake-test-token", chatId: "12345", ...rendered };
    await provider.sendMessage(input);
    await provider.editMessageText({ ...input, messageId: 9 });
    for (const [, request] of fetchMock.mock.calls) {
      const body = JSON.parse(String(request?.body));
      expect(body.text).toBe(rendered.text);
      expect(body.entities).toEqual(productEntities);
      expect(body).not.toHaveProperty("parse_mode");
    }
  } finally {
    fetchMock.mockRestore();
  }
});

test.each([
  { locale: "ar", add: "أضف إلى سلتك", view: "عرض السلة", proceed: "متابعة إلى السلة",
    increase: "أضف قطعة +", remove: "حذف من السلة", decrease: "قلل قطعة −", one: "في سلتك: قطعة واحدة", two: "في سلتك: 2" },
  { locale: "en", add: "Add to your cart", view: "View cart", proceed: "Continue to cart",
    increase: "Add one +", remove: "Remove from cart", decrease: "Remove one −", one: "In your cart: 1 item", two: "In your cart: 2" },
] as const)("renders the zero, one and two-unit product states in $locale", (labels) => {
  const view = {
    kind: "product" as const, product, cartQuantity: 0, cartCount: 4,
    imageMediaIds: [product.imageMediaId!],
  };
  const input = { locale: labels.locale, revision: 5, appOrigin: "https://nokmel.test", botUsername: "NokmelTestBot" };
  const zero = renderChannelView(view, input);
  expect(zero.keyboard.slice(0, 2)).toEqual([
    [{ text: `🛒 ${labels.add}`, callbackData: `t:5:${product.id}`, style: "success" }],
    [{ text: `🛒 ${labels.view} (4)`, callbackData: "g:5", style: "primary" }],
  ]);
  expect(zero.keyboard.flat().some(({ callbackData }) => callbackData?.startsWith("pg:"))).toBe(false);
  for (const quantity of [1, 2]) {
    const state = renderChannelView({ ...view, cartQuantity: quantity, cartCount: 4 + quantity }, input);
    expect(state.keyboard[0]).toEqual([
      { text: `🛒 ${labels.proceed} (${4 + quantity})`, callbackData: "g:5", style: "success" },
    ]);
    expect(state.keyboard[1]).toEqual([
      { text: labels.increase, callbackData: `q:5:${product.skuId}:${quantity + 1}` },
      quantity === 1
        ? { text: `🗑️ ${labels.remove}`, callbackData: `q:5:${product.skuId}:0`, style: "danger" }
        : { text: labels.decrease, callbackData: `q:5:${product.skuId}:1` },
    ]);
    expect(state).toMatchObject({ caption: expect.stringContaining(quantity === 1 ? labels.one : labels.two) });
    expect(state.keyboard.flat().filter(({ callbackData }) => callbackData === "g:5")).toHaveLength(1);
    expect(state.keyboard.flat().some(({ callbackData }) => callbackData === "o:5")).toBe(false);
    expect(state.keyboard.flat().some(({ url }) => url && new URL(url).searchParams.get("url")
      === `https://t.me/NokmelTestBot?start=p_${product.id}`)).toBe(true);
  }
});

test("keeps the Android catalog product names in actionable rows when one item needs a fallback", () => {
  const names = ["منتج QA-MEDIA-01 التجريبي", "باكارا روج 540", "لطافة خمرة", "لانكوم لا في إي بيل",
    "إيف سان لوران ليبر أو دو بارفان"];
  const normal = names.map((name, index) => ({
    ...product, id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, name, priceMinor: 350_000,
  }));
  const exceptional = { ...product, name: "عطر ".repeat(25) + "إصدار 2026 سعة 100 مل" };
  const view = renderChannelView({
    kind: "results", catalogKind: "search", title: "النتائج", cartCount: 2, page: 2,
    items: [...normal, exceptional], hasNext: true, hasPrevious: true,
  }, { locale: "ar", revision: 9, appOrigin: "https://nokmel.test" });
  if (view.kind !== "text") throw new Error("Expected a catalog text message.");
  for (const [index, item] of normal.entries()) {
    expect(view.text).not.toContain(item.name);
    expect(view.keyboard[index]).toEqual([{ text: `${item.name} · 🏷️ \u20663,500 ج.م\u2069`, callbackData: `p:9:${item.id}` }]);
  }
  expect(view.text).toContain("الصفحة 2");
  expect(view.text).toContain(exceptional.name);
  expect(view.keyboard[5]).toEqual([{ text: "عرض 1", callbackData: `p:9:${exceptional.id}` }]);
});

test("keeps the ordered photo actions and selected image without a progress footer", () => {
  const item = { kind: "product" as const, product, cartQuantity: 0, cartCount: 0,
    imageMediaIds: ["first", "second", "third"], photoIndex: 1 };
  const options = { revision: 5, appOrigin: "https://nokmel.test" };
  const ar = renderChannelView(item, { ...options, locale: "ar" });
  const en = renderChannelView(item, { ...options, locale: "en" });
  expect(ar.keyboard[0].map(({ callbackData }) => callbackData)).toEqual(["pg:5:0", "pg:5:2"]);
  expect(en.keyboard[0].map(({ callbackData }) => callbackData)).toEqual(["pg:5:2", "pg:5:0"]);
  for (const locale of ["ar", "en"] as const) {
    const next = renderChannelView({ ...item, photoIndex: 2 }, { ...options, locale });
    expect(next).toMatchObject({ mediaId: "third", caption: expect.not.stringMatching(/3\/3|معرض الصور|Product gallery|[●○]/u) });
  }
});

test("sends and edits a truncated photo product with native caption spans and saved bytes", async () => {
  const descriptionStart = "x".repeat(218);
  const rendered = renderChannelView({
    kind: "product",
    product: { ...product, name: mixedTitle, priceMinor: 320_075, description: `${descriptionStart}👩‍💻 tail` },
    imageMediaIds: [product.imageMediaId!, product.category.id],
    cartQuantity: 0,
    cartCount: 0,
  }, { locale: "ar", revision: 5, appOrigin: "https://nokmel.test" });
  if (rendered.kind !== "photo") throw new Error("Expected a product photo.");
  expect(rendered.caption).toContain(descriptionStart + "…");
  expect(rendered.caption.endsWith(descriptionStart + "…")).toBe(true);
  expect(rendered.keyboard.flat()).toContainEqual({ text: "الوصف الكامل", callbackData: "pd:5" });
  expect(rendered.entities).toEqual(productEntities);
  expect(rendered.keyboard[0]).toEqual([
    { text: "‹ الصورة السابقة", callbackData: "pg:5:1" },
    { text: "الصورة التالية ›", callbackData: "pg:5:1" },
  ]);

  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({ ok: true, result: { message_id: 9 } }),
  );
  try {
    const photo = new Blob(["product-photo-bytes"], { type: "image/jpeg" });
    const provider = createTelegramProvider();
    const input = {
      ...rendered,
      token: "fake-test-token",
      chatId: "12345",
      photo,
    };
    await provider.sendPhoto(input);
    await provider.editMessageMedia({ ...input, messageId: 9 });
    const body = fetchMock.mock.calls[0]?.[1]?.body;
    if (!(body instanceof FormData)) throw new Error("Expected multipart upload.");
    expect(body.get("photo")).toBe("attach://image");
    expect(body.get("caption")).toBe(rendered.caption);
    expect(JSON.parse(String(body.get("caption_entities")))).toEqual(productEntities);
    expect(JSON.parse(String(body.get("reply_markup"))).inline_keyboard[0]).toEqual([
      { text: "‹ الصورة السابقة", callback_data: "pg:5:1" },
      { text: "الصورة التالية ›", callback_data: "pg:5:1" },
    ]);
    const file = body.get("image");
    if (!(file instanceof Blob)) throw new Error("Expected image bytes.");
    expect(await file.text()).toBe("product-photo-bytes");

    const edit = fetchMock.mock.calls[1]?.[1]?.body;
    if (!(edit instanceof FormData)) throw new Error("Expected multipart media edit.");
    expect(JSON.parse(String(edit.get("media")))).toEqual({
      type: "photo", media: "attach://image", caption: rendered.caption, caption_entities: productEntities,
    });
  } finally {
    fetchMock.mockRestore();
  }
});
