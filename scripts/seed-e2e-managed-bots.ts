import { randomUUID } from "node:crypto";
import { requireLocalFixtureDatabase, seedVerifiedFounder } from "../tests/fixtures/founder-mfa";
import { eq, sql } from "drizzle-orm";
import { createDatabase } from "../src/db/create-database";
import { channelConnections, managedBotAttempts, managedBotEnrollments, stores } from "../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../src/modules/identity";
import {
  createDraftStore,
  issueInvitation,
  acceptInvitation,
} from "../src/modules/stores";
import { managedBotAttempt } from "../src/modules/channels";
import {
  encryptChannelSecret,
  generateChannelSecret,
  hashChannelSecret,
} from "../src/modules/channels/secret-box";

// Synthetic fixtures only. Tokens match the managed-bot configuration format
// and are never real Telegram credentials.
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

const url = process.env.UX01_E2E_DATABASE_URL;
if (!url) throw new Error("UX01_E2E_DATABASE_URL is required.");
requireLocalFixtureDatabase(url);

const connection = createDatabase(url);
const db = connection.db;

async function main() {
  const existing = await db.execute<{ count: number }>(sql`select count(*)::int as count from users`);
  if (Number(existing[0]?.count ?? 0) !== 0) {
    throw new Error("The UX01 E2E database must be empty before seeding.");
  }

  const adminUser = await bootstrapFirstAdmin(db, { email: "admin@example.test", password });
  const { principal: admin } = await seedVerifiedFounder(db, adminUser);

  const storeA = await createDraftStore(db, admin, { name: "Store A", operationKey: randomUUID() });
  const storeB = await createDraftStore(db, admin, { name: "Store B", operationKey: randomUUID() });
  const storeC = await createDraftStore(db, admin, { name: "Store C", operationKey: randomUUID() });
  const storeD = await createDraftStore(db, admin, { name: "Store D", operationKey: randomUUID() });
  const ownerA = await acceptMerchant(admin, storeA.store.id, "owner-a@example.test", "owner");
  const ownerB = await acceptMerchant(admin, storeB.store.id, "owner-b@example.test", "owner");
  const ownerC = await acceptMerchant(admin, storeC.store.id, "owner-c@example.test", "owner");
  const ownerD = await acceptMerchant(admin, storeD.store.id, "owner-d@example.test", "owner");
  // Member fixture for the TG-01 owner-only read check.
  await acceptMerchant(admin, storeA.store.id, "member-a@example.test", "member");
  await db.insert(managedBotEnrollments).values([
    { storeId: storeA.store.id, ownerId: ownerA.userId, status: "active", approvedBy: admin.userId, approvedAt: new Date(), reviewedAt: new Date() },
    { storeId: storeB.store.id, ownerId: ownerB.userId, status: "active", approvedBy: admin.userId, approvedAt: new Date(), reviewedAt: new Date() },
    // Store D exercises an eligible owner with no bot or pending attempt in the independent test environment.
    { storeId: storeD.store.id, ownerId: ownerD.userId, status: "active", approvedBy: admin.userId, approvedAt: new Date(), reviewedAt: new Date() },
  ]);

  // Store C represents an active storefront with a provider-verified bot.
  // Synthetic credentials only; no provider request is made here.
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeC.store.id));
  const webhookSecret = generateChannelSecret();
  await db.insert(channelConnections).values({
    storeId: storeC.store.id,
    status: "active",
    providerBotId: "49001",
    botUsername: "nks_active_c_bot",
    botTokenCiphertext: encryptChannelSecret(`49001:${"C".repeat(35)}`),
    webhookSecretHash: hashChannelSecret(webhookSecret),
    webhookSecretCiphertext: encryptChannelSecret(webhookSecret),
    webhookUrl: "https://telegram.example.test/api/channels/telegram/fixture",
    linkedByUserId: ownerC.userId,
    linkedTelegramUserId: "42000043",
    linkedTelegramChatId: "42000043",
    linkedTelegramUsername: "owner_c_tg",
    providerVerifiedAt: new Date(),
    activatedAt: new Date(),
  });

  // Store A, storefront: attempt awaiting Telegram creation (resume across reload/tabs).
  const awaiting = await managedBotAttempt(db, {
    storeId: storeA.store.id, owner: ownerA, purpose: "storefront", start: true,
  });
  if (!awaiting) throw new Error("Expected a fresh storefront attempt for Store A.");
  // Keep the fixture live for repeated runs instead of the ten-minute production TTL.
  await db.update(managedBotAttempts).set({
    expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
  }).where(eq(managedBotAttempts.id, awaiting.id));

  // Store A, merchant: bot created, next step is linking (creation ≠ connection).
  const created = await managedBotAttempt(db, {
    storeId: storeA.store.id, owner: ownerA, purpose: "merchant", start: true,
  });
  if (!created) throw new Error("Expected a fresh merchant attempt for Store A.");
  await db.update(managedBotAttempts).set({
    childBotId: "43002",
    challengeCiphertext: null,
    telegramUserId: "42000042",
    telegramUsername: "owner_tg",
    expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
  }).where(eq(managedBotAttempts.id, created.id));
  await db.update(managedBotEnrollments).set({ telegramUserId: "42000042" }).where(eq(managedBotEnrollments.storeId, storeA.store.id));

  // Store B, storefront: expired attempt → explicit "start a new attempt" state.
  const expired = await managedBotAttempt(db, {
    storeId: storeB.store.id, owner: ownerB, purpose: "storefront", start: true,
  });
  if (!expired) throw new Error("Expected a fresh storefront attempt for Store B.");
  await db.update(managedBotAttempts).set({
    expiresAt: new Date(Date.now() - 60_000),
  }).where(eq(managedBotAttempts.id, expired.id));

  process.stdout.write(
    JSON.stringify({
      stores: { a: storeA.store.id, b: storeB.store.id, c: storeC.store.id, d: storeD.store.id },
      seeded: true,
    }) + "\n",
  );
}

async function acceptMerchant(
  admin: Principal,
  storeId: string,
  email: string,
  role: "owner" | "member",
): Promise<Principal> {
  const invitation = await issueInvitation(db, admin, {
    storeId,
    email,
    role,
    ttlHours: 72,
    operationKey: randomUUID(),
  });
  if (!invitation.token) throw new Error("Expected a fresh invitation token.");
  const { token, verificationCode } = invitation;
  const accepted = await acceptInvitation(db, { token, verificationCode, password });
  const principal = await authenticateSession(db, accepted.session.sessionToken);
  if (!principal) throw new Error("Expected an authenticated merchant.");
  return principal;
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "seed failed"}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await connection.close();
  });
