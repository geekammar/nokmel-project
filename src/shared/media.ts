export const PRODUCT_IMAGE_LIMIT = 6;
export const PRODUCT_IMAGE_MAX_SIDE = 8192;
export const PRODUCT_IMAGE_MAX_PIXELS = 24_000_000;

export const MEDIA_MAX_BYTES = 2_000_000;
export const MEDIA_BASE64_MAX_LENGTH = Math.ceil((MEDIA_MAX_BYTES * 4) / 3) + 4;
export const MEDIA_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type MediaContentType = (typeof MEDIA_CONTENT_TYPES)[number];
