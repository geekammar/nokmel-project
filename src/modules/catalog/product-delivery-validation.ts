import { DELIVERY_FILE_MAX_BYTES, DELIVERY_MESSAGE_MAX_LENGTH, DELIVERY_URL_MAX_LENGTH } from "@/shared/product-delivery";
import { AppError } from "../identity";

const invalid = (field: string): never => { throw new AppError("invalid_input", 400, { field }); };

export function parseProductDelivery(body: Record<string, unknown>) {
  const { enabled, expectedRevision, message, url, fileAction, fileName, fileBase64 } = body;
  if (typeof enabled !== "boolean") return invalid("enabled");
  if (typeof expectedRevision !== "number" || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return invalid("expectedRevision");
  if (!enabled) return { enabled: false as const, expectedRevision };
  if (typeof message !== "string" || !message.trim() || message.trim().length > DELIVERY_MESSAGE_MAX_LENGTH || message.includes("\0")) return invalid("message");
  let link: string | null = null;
  if (url !== null && url !== undefined && url !== "") {
    if (typeof url !== "string" || url.length > DELIVERY_URL_MAX_LENGTH || /[\s\x00-\x1f\x7f]/.test(url)) return invalid("url");
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" || parsed.username || parsed.password) return invalid("url");
      link = parsed.href;
      if (link.length > DELIVERY_URL_MAX_LENGTH) return invalid("url");
    } catch { return invalid("url"); }
  }
  if (fileAction !== "keep" && fileAction !== "remove" && fileAction !== "replace") return invalid("fileAction");
  let file: { fileName: string; fileBytes: Buffer } | null = null;
  if (fileAction === "replace") {
    if (typeof fileName !== "string" || fileName.length > 120 || !/^[^/\\\p{C}]+\.pdf$/iu.test(fileName)) return invalid("fileName");
    if (typeof fileBase64 !== "string" || fileBase64.length > Math.ceil(DELIVERY_FILE_MAX_BYTES / 3) * 4) return invalid("file");
    const bytes = Buffer.from(fileBase64, "base64");
    if (bytes.toString("base64") !== fileBase64 || bytes.length > DELIVERY_FILE_MAX_BYTES || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") return invalid("file");
    file = { fileName, fileBytes: bytes };
  } else if (fileName !== undefined || fileBase64 !== undefined) return invalid("file");
  return { enabled: true as const, expectedRevision, message: message.trim(), url: link, fileAction, file };
}
