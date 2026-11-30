import { afterEach, expect, it, vi } from "vitest";
import { createTelegramManagerProvider } from "../../src/modules/channels/telegram-api";

afterEach(() => vi.unstubAllGlobals());

it("requests managed bot creation with a private reply keyboard and retrieves the issued token", async () => {
  const issued = "123456:abcdefghijklmnopqrstuvwxyz";
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ ok: true, result: { message_id: 12 } }))
    .mockResolvedValueOnce(Response.json({ ok: true, result: issued }));
  vi.stubGlobal("fetch", fetch);
  const provider = createTelegramManagerProvider();
  const token = "111111:abcdefghijklmnopqrstuvwxyz";
  await expect(provider.requestManagedBot({
    token, chatId: "42", text: "Create your storefront bot", label: "Create bot",
    requestId: 9, suggestedName: "QA Shop", suggestedUsername: "qa_shop_bot",
  })).resolves.toEqual({ messageId: 12 });
  expect(JSON.parse(fetch.mock.calls[0][1].body).reply_markup.keyboard[0][0]).toEqual({
    text: "Create bot",
    request_managed_bot: {
      request_id: 9, suggested_name: "QA Shop", suggested_username: "qa_shop_bot",
    },
  });
  await expect(provider.getManagedBotToken({ token, botId: "123456" })).resolves.toBe(issued);
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ user_id: 123456 });
});
