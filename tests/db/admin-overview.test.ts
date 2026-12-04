import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import { channelConnections, notificationBots } from "../../src/db/schema";
import {
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  acceptInvitation,
  createDraftStore,
  issueInvitation,
  listStoresForAdmin,
} from "../../src/modules/stores";
import { getAdminBotSummaries } from "../../src/app/[locale]/admin/_lib/store-bots";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("admin_overview");
  const connection = openDatabase(disposable.url);
  db = connection.db;
  close = connection.close;
});

afterAll(async () => {
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  await truncateIdentityTables(db);
});

function principalFor(user: {
  id: string;
  email: string;
  isPlatformAdmin: boolean;
}, isPlatformAdmin = user.isPlatformAdmin): Principal {
  return {
    userId: user.id,
    email: user.email,
    isPlatformAdmin,
    sessionId: randomUUID(),
    csrfTokenHash: "0".repeat(64),
    sessionExpiresAt: new Date(Date.now() + 60_000),
  };
}

async function adminPrincipal(): Promise<Principal> {
  const user = await bootstrapFirstAdmin(db, {
    email: "admin@example.com",
    password: PASSWORD,
  });
  return principalFor({ ...user, isPlatformAdmin: true });
}

async function createStore(admin: Principal, name: string): Promise<string> {
  const result = await createDraftStore(db, admin, {
    name,
    operationKey: randomUUID(),
  });
  return result.store.id;
}

async function inviteOwner(admin: Principal, storeId: string, email: string) {
  const result = await issueInvitation(db, admin, {
    storeId,
    email,
    role: "owner",
    ttlHours: 72,
    operationKey: randomUUID(),
  });
  if (!result.token) throw new Error("Expected a fresh invitation token.");
  return result.token;
}

test("admin store listing counts active owners and only unexpired pending invitations", async () => {
  const admin = await adminPrincipal();
  const storeId = await createStore(admin, "Overview Store");
  const otherStoreId = await createStore(admin, "Other Store");

  let page = await listStoresForAdmin(db, admin, { limit: 20 });
  let item = page.items.find((store) => store.id === storeId);
  expect(item).toMatchObject({ activeOwnerCount: 0, pendingInvitationCount: 0 });

  const token = await inviteOwner(admin, storeId, "owner@example.com");
  page = await listStoresForAdmin(db, admin, { limit: 20 });
  item = page.items.find((store) => store.id === storeId);
  expect(item).toMatchObject({ activeOwnerCount: 0, pendingInvitationCount: 1 });

  // The other store is untouched by the first store's invitation.
  expect(page.items.find((store) => store.id === otherStoreId)).toMatchObject({
    activeOwnerCount: 0,
    pendingInvitationCount: 0,
  });

  await acceptInvitation(db, { token, password: PASSWORD });
  page = await listStoresForAdmin(db, admin, { limit: 20 });
  item = page.items.find((store) => store.id === storeId);
  expect(item).toMatchObject({ activeOwnerCount: 1, pendingInvitationCount: 0 });

  const stale = new Date(Date.now() - 48 * 60 * 60 * 1000);
  await issueInvitation(db, admin, {
    storeId,
    email: "expired@example.com",
    role: "owner",
    ttlHours: 24,
    operationKey: randomUUID(),
    now: stale,
  });
  page = await listStoresForAdmin(db, admin, { now: new Date(), limit: 20 });
  item = page.items.find((store) => store.id === storeId);
  expect(item).toMatchObject({ activeOwnerCount: 1, pendingInvitationCount: 0 });
});

test("admin bot summaries expose lifecycle state and bot username only", async () => {
  const admin = await adminPrincipal();
  const storeId = await createStore(admin, "Bot Store");
  const empty = await getAdminBotSummaries(db, admin, [storeId]);
  expect(empty.get(storeId)).toEqual({
    storefront: { status: "none", username: null },
    notifications: { status: "none", username: null },
  });

  await db.insert(channelConnections).values({
    storeId,
    provider: "telegram",
    status: "active",
    providerBotId: `bot-${randomUUID()}`,
    botUsername: "storefront_demo_bot",
    botTokenCiphertext: "not-used-by-this-read-model",
    webhookSecretHash: "hash",
    webhookSecretCiphertext: "not-used-by-this-read-model",
    webhookUrl: "https://example.test/webhook",
    linkedByUserId: admin.userId,
  });
  await db.insert(notificationBots).values({
    storeId,
    provider: "telegram",
    status: "active",
    generation: 1,
    providerBotId: `bot-${randomUUID()}`,
    botUsername: "notification_demo_bot",
    botTokenCiphertext: "not-used-by-this-read-model",
    webhookSecretHash: "hash",
    webhookSecretCiphertext: "not-used-by-this-read-model",
    webhookUrl: "https://example.test/webhook",
    createdByUserId: admin.userId,
  });

  const summaries = await getAdminBotSummaries(db, admin, [storeId]);
  const summary = summaries.get(storeId);
  expect(summary).toEqual({
    storefront: { status: "active", username: "storefront_demo_bot" },
    notifications: { status: "active", username: "notification_demo_bot" },
  });
  expect(Object.keys(summary!.storefront).sort()).toEqual(["status", "username"]);
  expect(Object.keys(summary!.notifications).sort()).toEqual(["status", "username"]);
  expect(JSON.stringify(summary)).not.toContain("Ciphertext");
  expect(JSON.stringify(summary)).not.toContain("webhook");

  const merchant = principalFor(
    { id: randomUUID(), email: "merchant@example.com", isPlatformAdmin: false },
    false,
  );
  await expect(getAdminBotSummaries(db, merchant, [storeId])).rejects.toMatchObject({
    code: "forbidden",
  });
});
