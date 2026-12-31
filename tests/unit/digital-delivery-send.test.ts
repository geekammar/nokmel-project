import { afterEach, describe, expect, it, vi } from "vitest";
import { sendDigitalDelivery } from "../../src/modules/channels/digital-delivery";
import { createTelegramProvider } from "../../src/modules/channels/telegram-api";

const recipient = { token: "12345:fixture", chatId: "1000", locale: "ar" as const };
const message = "محتوى الدورة";
const pdf = Buffer.from("%PDF-1.7 fixture");
const link = "https://example.test/course";
const content = { message, url: null, fileName: null, fileBytes: null };

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("digital delivery transport", () => {
  it("sends plain message alone or message with optional URL in one operation", async () => {
    const sendMessage = vi.fn().mockResolvedValue({ messageId: 5 });
    const sendDocument = vi.fn();
    await expect(sendDigitalDelivery({ sendMessage, sendDocument }, recipient, content)).resolves.toEqual({ messageId: 5 });
    expect(sendMessage).toHaveBeenCalledWith({ token: recipient.token, chatId: recipient.chatId, text: message, keyboard: undefined });
    await sendDigitalDelivery({ sendMessage, sendDocument }, recipient, { ...content, url: link });
    expect(sendMessage.mock.calls[1][0].keyboard).toEqual([[{ text: "فتح الرابط", url: link }]]);
    expect(sendDocument).not.toHaveBeenCalled();
  });

  it("sends message, optional URL and PDF together, without a second send", async () => {
    const sendMessage = vi.fn();
    const sendDocument = vi.fn().mockResolvedValue({ messageId: 6 });
    const result = await sendDigitalDelivery({ sendMessage, sendDocument }, recipient, { message, url: link, fileName: "lesson.pdf", fileBytes: pdf });
    expect(result).toEqual({ messageId: 6 });
    expect(sendDocument).toHaveBeenCalledTimes(1);
    const input = sendDocument.mock.calls[0][0];
    expect(input).toMatchObject({ chatId: recipient.chatId, caption: message, filename: "lesson.pdf", keyboard: [[{ text: "فتح الرابط", url: link }]] });
    expect(Buffer.from(await input.document.arrayBuffer())).toEqual(pdf);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("refuses malformed payload and absent document provider without leaking any partial message", async () => {
    const sendMessage = vi.fn();
    for (const payload of [
      { ...content, url: "javascript:alert(1)" },
      { ...content, fileName: "lesson.pdf", fileBytes: pdf },
      { ...content, fileName: "../lesson.pdf", fileBytes: pdf },
    ]) await expect(sendDigitalDelivery({ sendMessage }, recipient, payload)).rejects.toMatchObject({ code: "provider_rejected" });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("uses real provider multipart document API in a mocked HTTP request", async () => {
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "test");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, result: { message_id: 17 } }), {
      status: 200, headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = createTelegramProvider();
    await expect(sendDigitalDelivery(provider, recipient, { message, url: link, fileName: "lesson.pdf", fileBytes: pdf })).resolves.toEqual({ messageId: 17 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/sendDocument$/);
    expect(options.redirect).toBe("error");
    expect(options.body).toBeInstanceOf(FormData);
    expect(options.body.get("chat_id")).toBe(recipient.chatId);
    expect(options.body.get("caption")).toBe(message);
    expect(options.body.get("document").name).toBe("lesson.pdf");
    expect(Buffer.from(await options.body.get("document").arrayBuffer())).toEqual(pdf);
    expect(JSON.parse(options.body.get("reply_markup")).inline_keyboard[0][0].url).toBe(link);
  });

  it("reports ambiguous network failure without attempting a second send", async () => {
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "test");
    const fetchMock = vi.fn().mockRejectedValue(new Error("network timeout"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendDigitalDelivery(createTelegramProvider(), recipient, { message, url: null, fileName: "lesson.pdf", fileBytes: pdf })).rejects.toMatchObject({ code: "ambiguous" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
