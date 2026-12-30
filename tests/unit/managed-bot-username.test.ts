import { describe, expect, it } from "vitest";
import { suggestedStoreBotUsername } from "@/modules/channels/managed-bot-username";

describe("suggested storefront bot username", () => {
  it("prefers the merchant's English spelling", () => {
    expect(suggestedStoreBotUsername("أفنان للعطور", "Afnan Perfumes")).toBe("afnanperfumesstorebot");
  });
  it("transliterates Arabic-only names and common trade terms locally", () => {
    expect(suggestedStoreBotUsername("أفنان للعطور")).toBe("afnanperfumesstorebot");
    expect(suggestedStoreBotUsername("أَفْنَان للعطور")).toBe("afnanperfumesstorebot");
  });
  it("normalizes accents, spaces and punctuation and guarantees a valid first letter", () => {
    expect(suggestedStoreBotUsername("123 Café & Gifts!")).toBe("cafegiftsstorebot");
    expect(suggestedStoreBotUsername("🎁 123")).toBe("nokmelstorebot");
  });
  it("preserves suffix and length when adding a collision discriminator", () => {
    const value = suggestedStoreBotUsername("An exceptionally long store name that exceeds the limit", null, "1a2b3c");
    expect(value).toHaveLength(32);
    expect(value).toMatch(/^[a-z][a-z0-9]{1,28}bot$/);
    expect(value).toMatch(/1a2b3cstorebot$/);
  });
});
