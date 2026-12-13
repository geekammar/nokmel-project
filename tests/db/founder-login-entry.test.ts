import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { generateSync } from "otplib";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { founderMfaChallenges, sessions, users } from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  authenticateSession, bootstrapFirstAdmin, hashPassword, signIn, verifyFounderLogin,
} from "../../src/modules/identity";
import {
  CSRF_COOKIE, CSRF_HEADER, MFA_PENDING_COOKIE, PREAUTH_COOKIE, SESSION_COOKIE,
} from "../../src/shared/cookies";
import { POST as loginRoute } from "../../src/app/api/auth/login/route";
import { configureTestMfa, seedVerifiedFounder } from "../fixtures/founder-mfa";
import {
  createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase,
} from "./support";

const state = vi.hoisted(() => ({ db: undefined as unknown as Database }));
vi.mock("@/db/client", () => ({ database: () => state.db }));

const PASSWORD = "correct horse battery staple";
const PREAUTH = "p".repeat(43);
const ORIGIN = "http://localhost";

let disposable: DisposableDatabase;
let close: () => Promise<void>;

beforeAll(async () => {
  configureTestMfa();
  disposable = await createDisposableDatabase("founder_login_entry");
  const connection = openDatabase(disposable.url);
  state.db = connection.db;
  close = connection.close;
  delete process.env.APP_ORIGIN;
});

afterAll(async () => {
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  await truncateIdentityTables(state.db);
  await state.db.execute(sql`truncate administrative_audit_events`);
});

function request(
  path: string,
  body: unknown,
  options: { csrf?: string; origin?: string; preauth?: boolean } = {},
): NextRequest {
  const headers = new Headers({
    origin: options.origin ?? ORIGIN,
    "content-type": "application/json",
    "x-forwarded-for": "127.0.0.1",
  });
  if (options.csrf) headers.set(CSRF_HEADER, options.csrf);
  const req = new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (options.preauth !== false) req.cookies.set(PREAUTH_COOKIE, PREAUTH);
  return req;
}

async function currentCode(seed: string) {
  const offset = Date.now() % 30_000;
  if (offset > 25_000) await new Promise((resolve) => setTimeout(resolve, 30_010 - offset));
  return generateSync({ secret: seed, epoch: Math.floor(Date.now() / 1000) });
}

async function founder() {
  const user = await bootstrapFirstAdmin(state.db, { email: "founder-entry@example.test", password: PASSWORD });
  return { user, ...await seedVerifiedFounder(state.db, user) };
}

async function merchant() {
  const [row] = await state.db.insert(users).values({
    email: "merchant-entry@example.test", passwordHash: await hashPassword(PASSWORD),
  }).returning();
  return row;
}

test("a dedicated Founder entry creates only the pending MFA challenge, and a full flow issues an evidence-bearing session", async () => {
  const { user, seed, generation, principal: fixture } = await founder();
  const destination = "/en/admin/merchants?q=cafe";
  const result = await signIn(state.db, {
    email: user.email, password: PASSWORD, ipHash: "founder-entry-ip",
    entry: "founder", mfa: { preauthToken: PREAUTH, returnPath: destination },
  });
  expect(result.kind).toBe("mfa");
  // Only the fixture's synthetic session exists; the challenge issued no session.
  const sessionsAfterChallenge = await state.db.select().from(sessions);
  expect(sessionsAfterChallenge.map((row) => row.id)).toEqual([fixture.sessionId]);
  const [challenge] = await state.db.select().from(founderMfaChallenges)
    .where(eq(founderMfaChallenges.userId, user.id));
  expect(challenge.returnPath).toBe(destination);

  const verified = await verifyFounderLogin(state.db, {
    token: result.kind === "mfa" ? result.token : "", preauthToken: PREAUTH, code: await currentCode(seed),
  });
  expect(verified.returnPath).toBe(destination);
  const principal = await authenticateSession(state.db, verified.session.sessionToken);
  expect(principal).toMatchObject({ userId: user.id, isPlatformAdmin: true });
  expect(principal?.mfaVerifiedAt).toBeInstanceOf(Date);
  const [stored] = await state.db.select().from(sessions).where(eq(sessions.id, principal!.sessionId));
  expect(stored.mfaGeneration).toBe(generation);
  expect(stored.mfaVerifiedAt).not.toBeNull();
});

test("valid merchant credentials at the Founder entry are denied generically without a session or challenge", async () => {
  const merchantUser = await merchant();
  await expect(
    signIn(state.db, {
      email: merchantUser.email, password: PASSWORD, ipHash: "merchant-entry-ip",
      entry: "founder", mfa: { preauthToken: PREAUTH, returnPath: "/en/admin" },
    }),
  ).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
  await expect(
    signIn(state.db, {
      email: merchantUser.email, password: "wrong horse battery staple", ipHash: "merchant-entry-ip",
    }),
  ).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
  expect(await state.db.select().from(sessions)).toHaveLength(0);
  expect(await state.db.select().from(founderMfaChallenges)).toHaveLength(0);
});

test("denied Founder-entry attempts count against the shared login throttles and are never reset", async () => {
  const merchantUser = await merchant();
  const denied = (ipHash: string) => signIn(state.db, {
    email: merchantUser.email, password: PASSWORD, ipHash,
    entry: "founder", mfa: { preauthToken: PREAUTH, returnPath: "/en/admin" },
  });
  // Eight denials from one address fill the per-address login budget.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await expect(denied("denied-entry-ip")).rejects.toMatchObject({ code: "invalid_credentials" });
  }
  await expect(denied("denied-entry-ip")).rejects.toMatchObject({ code: "rate_limited", status: 429 });
  // Denials also filled the shared per-account budget; fresh addresses cannot
  // bypass it, so no address-rotation privilege gain is possible.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await expect(denied(`denied-entry-ip-${attempt + 2}`)).rejects.toMatchObject({ code: "invalid_credentials" });
  }
  await expect(denied("denied-entry-ip-10")).rejects.toMatchObject({ code: "rate_limited", status: 429 });
  expect(await state.db.select().from(sessions)).toHaveLength(0);
  expect(await state.db.select().from(founderMfaChallenges)).toHaveLength(0);
});

test("merchant login and the legacy shared Founder flow remain intact", async () => {
  const merchantUser = await merchant();
  const signed = await signIn(state.db, { email: merchantUser.email, password: PASSWORD, ipHash: "legacy-ip" });
  expect(signed.kind).toBe("session");
  if (signed.kind === "session") expect(signed.user.isPlatformAdmin).toBe(false);

  const founderUser = await founder();
  const legacy = await signIn(state.db, {
    email: founderUser.user.email, password: PASSWORD, ipHash: "legacy-founder-ip",
    mfa: { preauthToken: PREAUTH, returnPath: "/en/admin" },
  });
  expect(legacy.kind).toBe("mfa");
});

test("the login route rejects unknown entry values before touching throttles", async () => {
  for (const entry of ["admin", "founder ", "FOUNDER", 42, { founder: true }]) {
    const response = await loginRoute(request("/api/auth/login", {
      email: "nobody@example.test", password: PASSWORD, locale: "en", entry,
    }, { csrf: PREAUTH }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "invalid_input", field: "entry" } });
  }
});

test("the login route denies a merchant at the Founder entry without cookies and keeps founders scoped", async () => {
  const merchantUser = await merchant();
  const denied = await loginRoute(request("/api/auth/login", {
    email: merchantUser.email, password: PASSWORD, locale: "en", entry: "founder", next: "/en/admin",
  }, { csrf: PREAUTH }));
  expect(denied.status).toBe(401);
  expect(await denied.json()).toEqual({ error: { code: "invalid_credentials" } });
  expect(denied.cookies.get(SESSION_COOKIE)).toBeUndefined();
  expect(denied.cookies.get(CSRF_COOKIE)).toBeUndefined();
  expect(denied.cookies.get(MFA_PENDING_COOKIE)?.maxAge).toBe(0);

  const { user, principal } = await founder();
  const started = await loginRoute(request("/api/auth/login", {
    email: user.email, password: PASSWORD, locale: "en", entry: "founder", next: "https://evil.example/en/admin",
  }, { csrf: PREAUTH }));
  expect(started.status).toBe(200);
  expect(await started.json()).toEqual({ redirectTo: "/en/login/mfa" });
  const pending = started.cookies.get(MFA_PENDING_COOKIE)!;
  expect(pending.value).toBeTruthy();
  const [challenge] = await state.db.select().from(founderMfaChallenges)
    .where(eq(founderMfaChallenges.userId, user.id));
  expect(challenge.returnPath).toBe("/en/admin");
  // The founder login issued only a challenge: the fixture session remains the
  // only session row.
  const sessionRows = await state.db.select().from(sessions);
  expect(sessionRows.map((row) => row.id)).toEqual([principal.sessionId]);
});

test("a Founder-entry return path to merchants survives valid MFA completion", async () => {
  const { user, seed } = await founder();
  const next = `/en/admin/merchants/${randomUUID()}?tab=journey`;
  const started = await loginRoute(request("/api/auth/login", {
    email: user.email, password: PASSWORD, locale: "en", entry: "founder", next,
  }, { csrf: PREAUTH }));
  const pending = started.cookies.get(MFA_PENDING_COOKIE)!.value;
  const verified = await verifyFounderLogin(state.db, {
    token: pending, preauthToken: PREAUTH, code: await currentCode(seed),
  });
  expect(verified.returnPath).toBe(next);
});

test("a Founder-entry return path with validated Store cursor survives valid MFA completion", async () => {
  const { user, seed } = await founder();
  const cursor = Buffer.from(
    JSON.stringify({ createdAt: "2026-12-12T10:00:00.000Z", id: randomUUID() }),
    "utf8",
  ).toString("base64url");
  const next = `/en/admin/stores?cursor=${cursor}`;
  const started = await loginRoute(request("/api/auth/login", {
    email: user.email, password: PASSWORD, locale: "en", entry: "founder", next,
  }, { csrf: PREAUTH }));
  const pending = started.cookies.get(MFA_PENDING_COOKIE)!.value;
  const verified = await verifyFounderLogin(state.db, {
    token: pending, preauthToken: PREAUTH, code: await currentCode(seed),
  });
  expect(verified.returnPath).toBe(next);
});

test("R03: disabled merchant credentials at the Founder entry return generic invalid_credentials while legacy keeps account_disabled", async () => {
  const [disabledMerchant] = await state.db.insert(users).values({
    email: "disabled-merchant@example.test",
    passwordHash: await hashPassword(PASSWORD),
    status: "disabled",
  }).returning();

  await expect(
    signIn(state.db, {
      email: disabledMerchant.email, password: PASSWORD, ipHash: "disabled-founder-ip",
      entry: "founder", mfa: { preauthToken: PREAUTH, returnPath: "/en/admin" },
    }),
  ).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });

  const denied = await loginRoute(request("/api/auth/login", {
    email: disabledMerchant.email, password: PASSWORD, locale: "en", entry: "founder", next: "/en/admin",
  }, { csrf: PREAUTH }));
  expect(denied.status).toBe(401);
  expect(await denied.json()).toEqual({ error: { code: "invalid_credentials" } });
  expect(denied.cookies.get(SESSION_COOKIE)).toBeUndefined();
  expect(denied.cookies.get(MFA_PENDING_COOKIE)?.maxAge).toBe(0);

  // Legacy shared login keeps account_disabled for valid credentials of a disabled account.
  await expect(
    signIn(state.db, {
      email: disabledMerchant.email, password: PASSWORD, ipHash: "disabled-legacy-ip",
    }),
  ).rejects.toMatchObject({ code: "account_disabled", status: 403 });

  // No session or challenge was issued, and throttles count the denials.
  expect(await state.db.select().from(sessions)).toHaveLength(0);
  expect(await state.db.select().from(founderMfaChallenges)).toHaveLength(0);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await expect(
      signIn(state.db, {
        email: disabledMerchant.email, password: PASSWORD, ipHash: "disabled-throttle-ip",
        entry: "founder", mfa: { preauthToken: PREAUTH, returnPath: "/en/admin" },
      }),
    ).rejects.toMatchObject({ code: "invalid_credentials", status: 401 });
  }
  await expect(
    signIn(state.db, {
      email: disabledMerchant.email, password: PASSWORD, ipHash: "disabled-throttle-ip",
      entry: "founder", mfa: { preauthToken: PREAUTH, returnPath: "/en/admin" },
    }),
  ).rejects.toMatchObject({ code: "rate_limited", status: 429 });
});
