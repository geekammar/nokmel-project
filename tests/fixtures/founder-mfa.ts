import { randomBytes, randomUUID } from "node:crypto";
import { founderMfaFactors, sessions } from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import { authenticateSession, generateOpaqueToken, hashToken } from "../../src/modules/identity";
import { encryptMfaSeed, newMfaSeed } from "../../src/modules/identity/mfa-secrets";

export function configureTestMfa() {
  process.env.FOUNDER_MFA_ENVIRONMENT ??= "isolated-test";
  process.env.FOUNDER_MFA_ACTIVE_KEY_ID ??= "test";
  process.env.FOUNDER_MFA_SEED_KEYS ??= JSON.stringify({ test: randomBytes(32).toString("base64url") });
  process.env.FOUNDER_MFA_RECOVERY_KEY ??= randomBytes(32).toString("base64url");
}

// Synthetic verified founder for commerce tests that do not exercise login.
// The application has no route or command that issues a session this way.
export async function seedVerifiedFounder(db: Database, user: { id: string }) {
  configureTestMfa();
  const generation = randomUUID();
  const seed = newMfaSeed();
  const now = new Date();
  const sessionToken = generateOpaqueToken();
  const csrfToken = generateOpaqueToken();
  await db.transaction(async (tx) => {
    await tx.insert(founderMfaFactors).values({
      userId: user.id, generation, lastAcceptedStep: Math.floor(now.getTime() / 30_000) - 1,
      encryptedSeed: encryptMfaSeed(seed, user.id, generation),
    });
    await tx.insert(sessions).values({
      userId: user.id, tokenHash: hashToken(sessionToken), csrfTokenHash: hashToken(csrfToken),
      mfaGeneration: generation, mfaVerifiedAt: now, expiresAt: new Date(now.getTime() + 3_600_000),
    });
  });
  const principal = await authenticateSession(db, sessionToken);
  if (!principal?.mfaVerifiedAt) throw new Error("Synthetic founder MFA session was not created.");
  return { principal, sessionToken, csrfToken, seed, generation };
}

export function requireLocalFixtureDatabase(url: string) {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) {
    throw new Error("Browser fixtures require a disposable loopback database.");
  }
}
