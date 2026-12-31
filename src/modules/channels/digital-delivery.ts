import { DELIVERY_FILE_MAX_BYTES, DELIVERY_MESSAGE_MAX_LENGTH, DELIVERY_URL_MAX_LENGTH } from "@/shared/product-delivery";
import { TelegramProviderError, type TelegramProvider, type TelegramKeyboard } from "./telegram-provider";

export type DigitalDeliveryContent = {
  message: string;
  url: string | null;
  fileName: string | null;
  fileBytes: Buffer | null;
};

/** One provider call per paid line: a PDF with caption and optional link,
 * or a plain text message with optional link. No partial multi-call delivery. */
export async function sendDigitalDelivery(
  provider: Pick<TelegramProvider, "sendMessage" | "sendClassifiedMessage" | "sendDocument">,
  recipient: { token: string; chatId: string; locale: "ar" | "en" },
  content: DigitalDeliveryContent,
): Promise<{ messageId: number }> {
  const invalid = () => { throw new TelegramProviderError("provider_rejected"); };
  if (!content.message.trim() || content.message.length > DELIVERY_MESSAGE_MAX_LENGTH || content.message.includes("\0")) invalid();
  let keyboard: TelegramKeyboard | undefined;
  if (content.url !== null) {
    if (content.url.length > DELIVERY_URL_MAX_LENGTH || /[\s\x00-\x1f\x7f]/.test(content.url)) invalid();
    let url: URL;
    try { url = new URL(content.url); } catch { throw new TelegramProviderError("provider_rejected"); }
    if (url.protocol !== "https:" || url.username || url.password) invalid();
    keyboard = [[{ text: recipient.locale === "ar" ? "فتح الرابط" : "Open link", url: url.href }]];
  }
  const base = { token: recipient.token, chatId: recipient.chatId, keyboard };
  if (content.fileName === null && content.fileBytes === null) {
    return provider.sendClassifiedMessage
      ? provider.sendClassifiedMessage({ ...base, text: content.message })
      : provider.sendMessage({ ...base, text: content.message });
  }
  if (!content.fileName || !content.fileBytes ||
      content.fileName.length > 120 || !/^[^/\\\p{C}]+\.pdf$/iu.test(content.fileName) ||
      content.fileBytes.length > DELIVERY_FILE_MAX_BYTES ||
      content.fileBytes.subarray(0, 5).toString("ascii") !== "%PDF-" || !provider.sendDocument) {
    throw new TelegramProviderError("provider_rejected");
  }
  return provider.sendDocument({
    ...base, caption: content.message, filename: content.fileName,
    document: new Blob([new Uint8Array(content.fileBytes)], { type: "application/pdf" }),
  });
}
