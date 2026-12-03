import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import type { BuyerCatalogItem } from "../../src/modules/catalog";
import { createTelegramProvider } from "../../src/modules/channels/telegram-api";
import { renderChannelView } from "../../src/modules/channels/render-telegram";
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
      expect(results.text).toContain("125.00");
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
      expect(photo.keyboard.flat().some((button) => button.text === "💬 Ask seller")).toBe(true);
    }
  });
});


test("sends saved storefront bytes and styled buttons through Telegram multipart", async () => {
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true, result: { message_id: 9 } }));
  try {
    const photo = new Blob(["store-cover-bytes"], { type: "image/jpeg" });
    await createTelegramProvider().sendPhoto({
      token: "fake-test-token",
      chatId: "12345",
      photoUrl: "https://protected.example.test/api/media/cover",
      photo,
      caption: "Store",
      headingLength: 5,
      keyboard: [[{ text: "🛒 Cart", callbackData: "g:1", style: "primary" }]],
    });
    const body = fetchMock.mock.calls[0]?.[1]?.body;
    expect(body).toBeInstanceOf(FormData);
    if (!(body instanceof FormData)) throw new Error("Expected multipart upload.");
    expect(body.get("photo")).toBe("attach://image");
    expect(body.get("caption_entities")).toBe('[{"type":"bold","offset":0,"length":5}]');
    expect(JSON.parse(String(body.get("reply_markup")))).toEqual({
      inline_keyboard: [[{ text: "🛒 Cart", callback_data: "g:1", style: "primary" }]],
    });
    const file = body.get("image");
    expect(file).toBeInstanceOf(Blob);
    if (!(file instanceof Blob)) throw new Error("Expected image bytes.");
    expect(await file.text()).toBe("store-cover-bytes");
  } finally {
    fetchMock.mockRestore();
  }
});
