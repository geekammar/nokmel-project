import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDirectCreationLink,
  directCreationDisplayName,
  directCreationEnabled,
  isValidDirectCreationUsername,
  normalizeDirectCreationUsername,
} from "../../src/shared/direct-creation";

afterEach(() => vi.unstubAllEnvs());

describe("direct creation spike", () => {
  it("normalizes and validates the Telegram bot username shape", () => {
    expect(normalizeDirectCreationUsername("  @NKD_AB12CD34S_BOT ")).toBe("nkd_ab12cd34s_bot");
    for (const valid of ["a_bot", "abcbot", "nkd_ab12cd34s_bot", "nkd_ab12cd34m_bot"]) {
      expect(isValidDirectCreationUsername(valid)).toBe(true);
    }
    for (const invalid of [
      "", "abot", "1abc_bot", "_abc_bot", "abc-bot", "abc_botx", "abc bot",
      `${"a".repeat(30)}bot`, "bot", "@",
    ]) {
      expect(isValidDirectCreationUsername(invalid)).toBe(false);
    }
  });

  it("builds the documented t.me/newbot link without any token or store id", () => {
    expect(buildDirectCreationLink({
      managerUsername: "fixturestore_bot",
      username: "@NKD_AB12CD34S_BOT",
      name: "  Store   A  ",
    })).toBe("https://t.me/newbot/fixturestore_bot/nkd_ab12cd34s_bot?name=Store+A");
    const arabic = buildDirectCreationLink({
      managerUsername: "fixturemerchant_bot",
      username: "nkd_ab12cd34m_bot",
      name: "متجر أ",
    });
    expect(arabic).not.toBeNull();
    const arabicUrl = new URL(arabic!);
    expect(arabicUrl.pathname).toBe("/newbot/fixturemerchant_bot/nkd_ab12cd34m_bot");
    expect(arabicUrl.searchParams.get("name")).toBe("متجر أ");
    expect(buildDirectCreationLink({
      managerUsername: "bad manager",
      username: "nkd_ab12cd34s_bot",
      name: "Store A",
    })).toBeNull();
    expect(buildDirectCreationLink({
      managerUsername: "fixturestore_bot",
      username: "not a username",
      name: "Store A",
    })).toBeNull();
  });

  it("keeps the suggested name bounded and safe for the query string", () => {
    expect(directCreationDisplayName("  Store\nA  ")).toBe("Store A");
    expect(directCreationDisplayName("")).toBe("Nokmel store");
    expect(Array.from(directCreationDisplayName("x".repeat(80)))).toHaveLength(48);
    expect(Array.from(directCreationDisplayName("😀".repeat(60)))).toHaveLength(48);
  });

  it("is closed unless the operator explicitly enables the flag", () => {
    vi.stubEnv("TELEGRAM_DIRECT_CREATION_ENABLED", "");
    expect(directCreationEnabled()).toBe(false);
    vi.stubEnv("TELEGRAM_DIRECT_CREATION_ENABLED", "TRUE");
    expect(directCreationEnabled()).toBe(false);
    vi.stubEnv("TELEGRAM_DIRECT_CREATION_ENABLED", "true");
    expect(directCreationEnabled()).toBe(true);
  });
});
