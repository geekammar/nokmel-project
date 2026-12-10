import { generateSync } from "otplib";
import { expect, test, vi } from "vitest";
import { activationDigest, matchedTotpStep, recoveryDigest } from "../../src/modules/identity/mfa-secrets";
import { hasFreshMfa } from "../../src/modules/identity/mfa-state";

// RFC 6238 SHA-1 test seed; these are public synthetic vectors.
const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

test("TOTP uses six ASCII digits, the actual matched step and five seconds of past-only allowance", () => {
  expect(matchedTotpStep(seed, "287082", new Date(59_000))).toBe(1);
  expect(matchedTotpStep(seed, "287082", new Date(60_000))).toBe(1);
  expect(matchedTotpStep(seed, "287082", new Date(64_999))).toBe(1);
  expect(matchedTotpStep(seed, "287082", new Date(65_000))).toBeNull();
  const future = generateSync({ secret: seed, epoch: 60 });
  expect(matchedTotpStep(seed, future, new Date(59_999))).toBeNull();
  for (const malformed of [287082, " 287082", "287082\n", "٢٨٧٠٨٢", "２８７０８２"]) {
    expect(matchedTotpStep(seed, malformed, new Date(59_000))).toBeNull();
  }
});

test("a collision in both eligible steps is rejected before any replay-floor decision", () => {
  const start = 910738 * 30_000;
  expect(matchedTotpStep(seed, "911617", new Date(start - 1))).toBe(910737);
  expect(matchedTotpStep(seed, "911617", new Date(start))).toBeNull();
  expect(matchedTotpStep(seed, "911617", new Date(start + 4_999))).toBeNull();
  expect(matchedTotpStep(seed, "911617", new Date(start + 5_000))).toBe(910738);
});

test("freshness includes exactly 299999ms and excludes 300000ms and future timestamps", () => {
  const verifiedAt = new Date(1_800_000_000_000);
  const at = (age: number) => new Date(verifiedAt.getTime() + age);
  expect(hasFreshMfa(verifiedAt, at(-1))).toBe(false);
  expect(hasFreshMfa(verifiedAt, at(0))).toBe(true);
  expect(hasFreshMfa(verifiedAt, at(299_999))).toBe(true);
  expect(hasFreshMfa(verifiedAt, at(300_000))).toBe(false);
  expect(hasFreshMfa(null, at(0))).toBe(false);
});

test("activation digests are scoped to environment, account and purpose", () => {
  vi.stubEnv("FOUNDER_MFA_ENVIRONMENT", "isolated-a");
  vi.stubEnv("FOUNDER_MFA_RECOVERY_KEY", Buffer.alloc(32, 3).toString("base64url"));
  try {
    const code = "synthetic-activation";
    const digest = activationDigest(code, "founder-a");
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(activationDigest(code, "founder-b")).not.toBe(digest);
    expect(recoveryDigest(code, "founder-a", "")).not.toBe(digest);
    vi.stubEnv("FOUNDER_MFA_ENVIRONMENT", "isolated-b");
    expect(activationDigest(code, "founder-a")).not.toBe(digest);
  } finally {
    vi.unstubAllEnvs();
  }
});
