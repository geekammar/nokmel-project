import { PRODUCT_IMAGE_MAX_PIXELS, PRODUCT_IMAGE_MAX_SIDE, type MediaContentType } from "@/shared/media";
import { AppError } from "../identity";

type Dimensions = { width: number; height: number };

function pngDimensions(bytes: Buffer): Dimensions | undefined {
  if (bytes.length < 33 || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") return;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function jpegDimensions(bytes: Buffer): Dimensions | undefined {
  // Walk the marker segments before compressed data; their lengths include the length field.
  let offset = 2;
  while (offset < bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 11 || length !== 8 + 3 * bytes[offset + 7]) return;
      return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) };
    }
    offset += length;
  }
}

function webpDimensions(bytes: Buffer): Dimensions | undefined {
  if (bytes.length < 20 || bytes.readUInt32LE(4) !== bytes.length - 8) return;
  const chunk = bytes.toString("ascii", 12, 16);
  const length = bytes.readUInt32LE(16);
  if (20 + length + (length % 2) > bytes.length) return;

  if (chunk === "VP8X" && length === 10) {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  if (chunk === "VP8L" && length >= 5 && bytes[20] === 0x2f) {
    const size = bytes.readUInt32LE(21);
    return { width: (size & 0x3fff) + 1, height: ((size >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8 " && length >= 10 && (bytes[20] & 1) === 0 && bytes.readUIntLE(23, 3) === 0x2a019d) {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
}

const readDimensions = {
  "image/png": pngDimensions,
  "image/jpeg": jpegDimensions,
  "image/webp": webpDimensions,
};

export function assertProductImageDimensions(bytes: Buffer, contentType: MediaContentType): void {
  const dimensions = readDimensions[contentType](bytes);
  if (!dimensions) throw new AppError("media_invalid", 400, { field: "file" });
  const { width, height } = dimensions;
  if (
    width === 0 || height === 0 ||
    width > PRODUCT_IMAGE_MAX_SIDE || height > PRODUCT_IMAGE_MAX_SIDE ||
    width * height > PRODUCT_IMAGE_MAX_PIXELS
  ) {
    throw new AppError("media_invalid", 400, { field: "file" });
  }
}
