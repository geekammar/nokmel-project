import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AppError, equalToken, hashToken } from "../identity";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;

function channelKey(): Buffer {
  const raw = process.env.CHANNEL_SECRET_KEY;
  if (!raw) throw new AppError("channel_provider_config", 503);
  const trimmed = raw.trim();
  for (const encoding of ["base64url", "base64"] as const) {
    const decoded = Buffer.from(trimmed, encoding);
    if (decoded.length === 32) return decoded;
  }
  throw new AppError("channel_provider_config", 503);
}

export function generateChannelSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function hashChannelSecret(secret: string): string {
  return hashToken(secret);
}

export function verifyChannelSecret(secret: string, expectedHash: string): boolean {
  return equalToken(hashToken(secret), expectedHash);
}

export function encryptChannelSecret(secret: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, channelKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptChannelSecret(value: string): string {
  const [version, ivValue, tagValue, ciphertextValue] = value.split(".");
  if (version !== VERSION || !ivValue || !tagValue || !ciphertextValue) {
    throw new AppError("channel_provider_config", 503);
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, channelKey(), Buffer.from(ivValue, "base64url"));
    decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextValue, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new AppError("channel_provider_config", 503);
  }
}
