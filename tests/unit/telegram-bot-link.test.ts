import { afterEach, describe, expect, it, vi } from "vitest";
import { androidCreationHref, openNewManagedBotAttempt, openTelegramBot, telegramBotDestination, telegramBotHref } from "../../src/ui/telegram-bot-link";

const fallback = "https://merchant.example/settings/telegram#notifications-title";
const link = "https://t.me/fixturemerchant_bot?start=abc_123";
describe("Telegram bot links", () => {
  it("targets official Android Telegram with the intact challenge and safe fallback", () => {
    expect(telegramBotDestination(link, "Android", fallback)).toBe(
      `intent://resolve?domain=fixturemerchant_bot&start=abc_123#Intent;scheme=tg;package=org.telegram.messenger;S.browser_fallback_url=${encodeURIComponent(fallback)};end`,
    );
  });
  it("preserves HTTPS on iOS and desktop", () => {
    expect(telegramBotDestination(link, "iPhone", fallback)).toBe(link);
    expect(telegramBotDestination(link, "Linux", fallback)).toBe(link);
  });
  it.each([
    "https://t.me.evil.example/fixturemerchant_bot?start=abc",
    "https://t.me/fixturemerchant_bot?start=x&start=y",
    "https://t.me/fixturemerchant_bot?start=x%23Intent",
    "https://t.me/fixturemerchant_bot#Intent",
    "https://t.me/fixturemerchant_bot/extra",
    "https://name@t.me/fixturemerchant_bot",
  ])("rejects invalid link %s", (value) => {
    expect(telegramBotDestination(value, "Android", fallback)).toBeNull();
  });
});

describe("managed bot handoff", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(["fixturestore_bot", "fixturemerchant_bot"])("uses the official package for %s on creation, continuation and confirmation", (username) => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { href: "https://merchant.example/settings/telegram?return=storefront#channel-title", assign } });
    vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (Linux; Android 15)" });
    const manager = `https://t.me/${username}?start=abc_123`;
    const expected = `intent://resolve?domain=${username}&start=abc_123#Intent;scheme=tg;package=org.telegram.messenger;S.browser_fallback_url=${encodeURIComponent("https://merchant.example/settings/telegram#channel-title")};end`;
    expect(telegramBotHref(manager)).toBe(expected);
    expect(openNewManagedBotAttempt(manager)).toBe(true);
    expect(assign).toHaveBeenCalledExactlyOnceWith(expected);
    assign.mockClear();
    const confirmed = `https://t.me/${username}?start=confirm_123`;
    expect(openTelegramBot(confirmed)).toBe(true);
    expect(assign).toHaveBeenCalledExactlyOnceWith(expected.replace("abc_123", "confirm_123"));
    expect(openTelegramBot("https://example.com/unsafe")).toBe(false);
    expect(assign).toHaveBeenCalledTimes(1);
    vi.stubGlobal("navigator", { userAgent: "Linux desktop" });
    assign.mockClear();
    expect(openNewManagedBotAttempt(manager)).toBe(false);
    expect(telegramBotHref(manager)).toBe(manager);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("Android store and direct creation", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("targets Telegram for a plain buyer URL and preserves encoded creation names", () => {
    vi.stubGlobal("window", { location: { href: fallback } });
    vi.stubGlobal("navigator", { userAgent: "Android 16" });
    expect(telegramBotHref("https://t.me/fixturestore_bot")).toContain(
      "intent://resolve?domain=fixturestore_bot#Intent;scheme=tg;package=org.telegram.messenger;");
    const direct = androidCreationHref("https://t.me/newbot/fixturestore_bot/afnan_bot?name=Rose+%26+%D8%B9%D9%88%D8%AF");
    expect(direct).toContain("intent://newbot?manager=fixturestore_bot&username=afnan_bot&name=Rose+%26+%D8%B9%D9%88%D8%AF#Intent;scheme=tg;package=org.telegram.messenger;");
    expect(androidCreationHref("https://t.me/newbot/fixturestore_bot/afnan_bot?start=abc")).toBeNull();
    expect(androidCreationHref("https://t.me.invalid/newbot/fixturestore_bot/afnan_bot")).toBeNull();
  });
});
