import { describe, expect, it } from "vitest";
import { telegramBotDestination } from "../../src/ui/telegram-bot-link";

const fallback = "https://merchant.example/settings/telegram#notifications-title";
const link = "https://t.me/Nokmelnotif_bot?start=abc_123";
describe("Telegram bot links", () => {
  it("targets official Android Telegram with the intact challenge and safe fallback", () => {
    expect(telegramBotDestination(link, "Android", fallback)).toBe(
      `intent://resolve?domain=Nokmelnotif_bot&start=abc_123#Intent;scheme=tg;package=org.telegram.messenger;S.browser_fallback_url=${encodeURIComponent(fallback)};end`,
    );
  });
  it("preserves HTTPS on iOS and desktop", () => {
    expect(telegramBotDestination(link, "iPhone", fallback)).toBe(link);
    expect(telegramBotDestination(link, "Linux", fallback)).toBe(link);
  });
  it.each([
    "https://t.me.evil.example/Nokmelnotif_bot?start=abc",
    "https://t.me/Nokmelnotif_bot?start=x&start=y",
    "https://t.me/Nokmelnotif_bot?start=x%23Intent",
    "https://t.me/Nokmelnotif_bot#Intent",
    "https://t.me/Nokmelnotif_bot/extra",
    "https://name@t.me/Nokmelnotif_bot",
  ])("rejects invalid link %s", (value) => {
    expect(telegramBotDestination(value, "Android", fallback)).toBeNull();
  });
});
