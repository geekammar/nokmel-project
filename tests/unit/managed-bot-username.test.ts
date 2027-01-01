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
  it("keeps suggestions bounded and independent of local reservations", () => {
    expect(suggestedStoreBotUsername("A")).toBe("astorebot");
    expect(suggestedStoreBotUsername("An exceptionally long store name")).toMatch(/^[a-z]{16}bot$/);
  });
});
