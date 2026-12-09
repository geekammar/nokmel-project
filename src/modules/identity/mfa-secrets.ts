import "server-only";

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { generateSecret, verifySync } from "otplib";

const PERIOD = 30;
const PAST_ALLOWANCE = 5;

export function newMfaSeed(): string {
  return generateSecret({ length: 20 });
}

export function matchedTotpStep(secret: string, token: unknown, now: Date): number | null {
  if (typeof token !== "string" || token.length !== 6 || /[^0-9]/.test(token)) return null;
  const epoch = Math.floor(now.getTime() / 1000);
  const options = { secret, token, algorithm: "sha1", digits: 6, period: PERIOD, epochTolerance: 0, t0: 0 } as const;
  const current = verifySync({ ...options, epoch });
  const previous = epoch % PERIOD < PAST_ALLOWANCE && epoch >= PERIOD
    ? verifySync({ ...options, epoch: epoch - PERIOD })
    : null;
  if (current.valid && previous?.valid) return null;
  const match = current.valid ? current : previous;
  return match?.valid && "timeStep" in match && typeof match.timeStep === "number" ? match.timeStep : null;
}

function configurationError(): Error {
  return new Error("Founder MFA key configuration is unavailable.");
}

function decodeKey(value: unknown): Buffer {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw configurationError();
  const key = Buffer.from(value, "base64url");
  if (key.toString("base64url") !== value) throw configurationError();
  return key;
}

function environment(): string {
  const label = process.env.FOUNDER_MFA_ENVIRONMENT;
  if (!label || !/^[a-zA-Z0-9_-]{1,64}$/.test(label)) throw configurationError();
  return label;
}

function seedKey(id: string): Buffer {
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id)) throw configurationError();
  let keys: Record<string, unknown>;
  try {
    keys = JSON.parse(process.env.FOUNDER_MFA_SEED_KEYS ?? "");
  } catch {
    throw configurationError();
  }
  if (!keys || !Object.hasOwn(keys, id)) throw configurationError();
  return decodeKey(keys[id]);
}

function context(purpose: string, userId: string, generation: string): string {
  return JSON.stringify([environment(), purpose, userId, generation]);
}

export function encryptMfaSeed(seed: string, userId: string, generation: string): string {
  const id = process.env.FOUNDER_MFA_ACTIVE_KEY_ID ?? "";
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", seedKey(id), nonce);
  cipher.setAAD(Buffer.from(context("totp", userId, generation)));
  const ciphertext = Buffer.concat([cipher.update(seed, "ascii"), cipher.final()]);
  return [id, nonce.toString("base64url"), ciphertext.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
}

export function decryptMfaSeed(envelope: string, userId: string, generation: string): string {
  const [id, nonce, ciphertext, tag, extra] = envelope.split(".");
  if (extra !== undefined || !nonce || !ciphertext || !tag) throw configurationError();
  const decipher = createDecipheriv("aes-256-gcm", seedKey(id), Buffer.from(nonce, "base64url"), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(context("totp", userId, generation)));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("ascii");
}

export function recoveryDigest(code: string, userId: string, generation: string): string {
  return createHmac("sha256", decodeKey(process.env.FOUNDER_MFA_RECOVERY_KEY))
    .update(context("recovery", userId, generation)).update("\0").update(code).digest("hex");
}

export function activationDigest(code: string, userId: string): string {
  return createHmac("sha256", decodeKey(process.env.FOUNDER_MFA_RECOVERY_KEY))
    .update(context("initial-enrollment-activation", userId, "")).update("\0").update(code).digest("hex");
}
