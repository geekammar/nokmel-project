import { AppError, assertBoundedText, assertUuid } from "../identity";
import {
  MEDIA_BASE64_MAX_LENGTH,
  MEDIA_MAX_BYTES,
  type MediaContentType,
} from "@/shared/media";

export { MEDIA_BASE64_MAX_LENGTH, MEDIA_MAX_BYTES };
export type { MediaContentType };
export type MediaKindValue = "store_cover" | "product_image";

export function assertMediaKind(value: unknown): MediaKindValue {
  if (value !== "store_cover" && value !== "product_image") {
    throw new AppError("invalid_input", 400, { field: "kind" });
  }
  return value;
}

export function assertMediaId(value: unknown, field = "mediaId"): string {
  return assertUuid(value, field);
}

export function assertMediaUpload(input: {
  contentType: unknown;
  filename: unknown;
  dataBase64: unknown;
}): { bytes: Buffer; contentType: MediaContentType; originalName: string } {
  if (typeof input.dataBase64 !== "string" || input.dataBase64.length > MEDIA_BASE64_MAX_LENGTH) {
    throw new AppError("media_invalid", 400, { field: "file" });
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(input.dataBase64) || input.dataBase64.length % 4 !== 0) {
    throw new AppError("media_invalid", 400, { field: "file" });
  }
  const bytes = Buffer.from(input.dataBase64, "base64");
  if (bytes.length === 0 || bytes.length > MEDIA_MAX_BYTES) {
    throw new AppError("media_invalid", 400, { field: "file" });
  }

  const detected = detectContentType(bytes);
  if (!detected || input.contentType !== detected) {
    throw new AppError("media_invalid", 400, { field: "file" });
  }

  const originalName = assertBoundedText(input.filename, "filename", 1, 120);
  return { bytes, contentType: detected, originalName };
}

export function detectContentType(bytes: Buffer): MediaContentType | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

const storeUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const STAGE_SERVICE_ID = "srv-dcj6akuc6qcc73af6skg";
const STAGE_APP_ORIGIN = "https://nokmel-rnd02c-staging.onrender.com";

export function usesStagingMediaPolicy(): boolean {
  return process.env.NOKMEL_DEPLOYMENT_ENV === "staging" ||
    process.env.NOKMEL_STAGING_ACCESS_ENABLED === "true" ||
    Boolean(process.env.NOKMEL_STAGING_MEDIA_STORE_ID);
}

export function usesScopedMediaPolicy(): boolean {
  const env = process.env;
  return usesStagingMediaPolicy() ||
    env.NOKMEL_DEPLOYMENT_ENV === "production" ||
    (env.NODE_ENV === "production" && (Boolean(env.RENDER_SERVICE_ID) || env.RENDER === "true"));
}

function hasOtherStagingEnvFlag(env: NodeJS.ProcessEnv): boolean {
  return Object.keys(env).some(
    (key) => key.startsWith("NOKMEL_STAGING_") && key !== "NOKMEL_STAGING_ACCESS_ENABLED" && env[key] !== undefined,
  );
}

export function mediaUploadPolicy(storeId?: string): "legacy" | "protected-staging" | "production-pilot" | null {
  const env = process.env;
  if (env.MEDIA_UPLOAD_MODE === "database-production-pilot") {
    const service = env.RENDER_SERVICE_ID;
    const stores = (env.NOKMEL_PRODUCTION_MEDIA_STORE_IDS ?? "").toLowerCase().split(",");
    if (
      env.NODE_ENV !== "production" ||
      env.NOKMEL_DEPLOYMENT_ENV !== "production" ||
      env.NOKMEL_STAGING_ACCESS_ENABLED !== "false" ||
      env.APP_ORIGIN === STAGE_APP_ORIGIN ||
      usesStagingMediaPolicy() ||
      hasOtherStagingEnvFlag(env) ||
      env.MEDIA_STAGING_APPROVED === "true" ||
      env.MEDIA_PRODUCTION_PILOT_APPROVED !== "true" ||
      !service || !/^srv-[a-z0-9]+$/.test(service) ||
      service === STAGE_SERVICE_ID ||
      service !== env.NOKMEL_PRODUCTION_MEDIA_SERVICE_ID ||
      stores.length > 3 || !stores.every(id => storeUuid.test(id)) ||
      new Set(stores).size !== stores.length ||
      !storeId || !stores.includes(storeId.toLowerCase())
    ) return null;
    return "production-pilot";
  }

  // Explicit Production must never inherit the synthetic legacy approval.
  if (env.NOKMEL_DEPLOYMENT_ENV === "production" ||
      (env.NODE_ENV === "production" && (env.RENDER_SERVICE_ID || env.RENDER === "true") &&
        env.NOKMEL_DEPLOYMENT_ENV !== "staging")) return null;

  if (process.env.MEDIA_UPLOAD_MODE !== "database-staging" || process.env.MEDIA_STAGING_APPROVED !== "true") {
    return null;
  }
  if (!usesStagingMediaPolicy()) return "legacy";

  const optedIn = process.env.NOKMEL_STAGING_MEDIA_STORE_ID;
  return process.env.NOKMEL_DEPLOYMENT_ENV === "staging" &&
    process.env.NOKMEL_STAGING_ACCESS_ENABLED === "true" &&
    typeof optedIn === "string" && storeUuid.test(optedIn) &&
    typeof storeId === "string" && storeId.toLowerCase() === optedIn.toLowerCase()
    ? "protected-staging" : null;
}

export function mediaUploadsEnabled(storeId?: string): boolean {
  return mediaUploadPolicy(storeId) !== null;
}
