import { describe, expect, it } from "vitest";
import { suggestedStoreBotUsername } from "@/modules/channels/managed-bot-username";

describe("suggested storefront bot username", () => {
  it("prefers the merchant's English spelling", () => {
    expect(suggestedStoreBotUsername("أفنان للعطور", "Afnan Perfumes")).toBe("afnanperfumesbot");
  });
  it("transliterates Arabic-only names and common trade terms locally", () => {
    expect(suggestedStoreBotUsername("أفنان للعطور")).toBe("afnanperfumesbot");
    expect(suggestedStoreBotUsername("أَفْنَان للعطور")).toBe("afnanperfumesbot");
  });
  it("normalizes accents, spaces and punctuation and guarantees a valid first letter", () => {
    expect(suggestedStoreBotUsername("123 Café & Gifts!")).toBe("cafegiftsbot");
    expect(suggestedStoreBotUsername("🎁 123")).toBe("nokmelbot");
  });
  it("tries the readable StoreBot fallback before a collision discriminator", () => {
    expect(suggestedStoreBotUsername("أفنان للعطور", null, 1, "1a2b3c")).toBe("afnanperfumesstorebot");
    expect(suggestedStoreBotUsername("أفنان للعطور", null, 2, "1a2b3c")).toBe("afnanperfumes1a2b3cstorebot");
  });
  it("keeps one-letter store names valid and bounds both readable variants", () => {
    expect(suggestedStoreBotUsername("A")).toBe("astorebot");
    const name = "An exceptionally long store name that exceeds the limit";
    expect(suggestedStoreBotUsername(name)).toMatch(/^[a-z][a-z0-9]{28}bot$/);
    expect(suggestedStoreBotUsername(name, null, 1)).toMatch(/^[a-z][a-z0-9]{23}storebot$/);
  });
  it("preserves suffix and length when adding a collision discriminator", () => {
    const value = suggestedStoreBotUsername("An exceptionally long store name that exceeds the limit", null, 2, "1a2b3c");
    expect(value).toHaveLength(32);
    expect(value).toMatch(/^[a-z][a-z0-9]{1,28}bot$/);
    expect(value).toMatch(/1a2b3cstorebot$/);
  });
});
