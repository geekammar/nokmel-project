import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../src/db/schema";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  administrativeAuditEvents, invitationRecipientProofs, invitations, managedBotEnrollments, memberships, operationKeys, sessions, users, stores, categories, channelConnections, products, productSkus, inventory,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import { bootstrapFirstAdmin, generateOpaqueToken, hashToken, hashPassword, authenticateSession } from "../../src/modules/identity";
import {
  acceptInvitation, createDraftStore, inspectInvitation, inviteDiscoveryOwner, issueDiscoveryLinkInvitation, issueInvitation, prepareInvitationRecipient, reissueInvitation, revokeInvitation,
} from "../../src/modules/stores";
import { ensureStagingInviteEnrollment, pendingStagingInviteEnrollment } from "../../src/modules/channels/staging-invite-enrollment";
import { launchDiscoveryStore, changeStoreControl } from "../../src/modules/founder-store-control";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

const password = "synthetic-merchant-password";
const email = "merchant-invitation@example.test";
let isolated: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  isolated = await createDisposableDatabase("secure_invites");
  ({ db, close } = openDatabase(isolated.url));
});
afterAll(async () => {
  await close();
  await isolated.drop();
});
beforeEach(async () => {
  await truncateIdentityTables(db);
  await db.execute(sql`truncate administrative_audit_events`);
});

async function setup() {
  const founder = await bootstrapFirstAdmin(db, { email: "invitation-founder@example.test", password });
  const { principal } = await seedVerifiedFounder(db, founder);
  const { store } = await createDraftStore(db, principal, { name: "Invitation store", operationKey: randomUUID() });
  const issue = (recipient = email) => issueInvitation(db, principal, {
    storeId: store.id, email: recipient, role: "owner", operationKey: randomUUID(),
  });
  return { founder, principal, store, issue };
}

test("separate proof is hashed, bound to one invitation, consumed with acceptance and audited once", async () => {
  const { issue } = await setup();
  const invite = await issue();
  const other = await issue("other-invitation@example.test");
  expect(invite.verificationCode).toMatch(/^[a-f0-9]{32}$/);
  expect(invite.verificationCode).not.toBe(invite.token);
  const [stored] = await db.select().from(invitationRecipientProofs)
    .where(eq(invitationRecipientProofs.invitationId, invite.invitation.id));
  expect(stored.codeHash).toMatch(/^[a-f0-9]{64}$/);
  expect(stored.codeHash).not.toContain(invite.verificationCode);
  const [link] = await db.select().from(invitations).where(eq(invitations.id, invite.invitation.id));
  expect(link.expiresAt.getTime() - link.createdAt.getTime()).toBe(48 * 3_600_000);
  await expect(acceptInvitation(db, { ...invite, verificationCode: other.verificationCode, password }))
    .rejects.toMatchObject({ code: "invitation_proof_invalid" });
  await expect(acceptInvitation(db, { ...invite, verificationCode: undefined, password }))
    .rejects.toMatchObject({ code: "invitation_proof_invalid" });
  expect(await db.select().from(users).where(eq(users.email, email))).toEqual([]);
  expect(await db.select().from(memberships)).toEqual([]);

  const accepted = await acceptInvitation(db, { ...invite, password });
  expect(accepted.user.email).toBe(email);
  expect(await db.select().from(invitationRecipientProofs)
    .where(eq(invitationRecipientProofs.invitationId, invite.invitation.id))).toEqual([]);
  await expect(acceptInvitation(db, { ...invite, password })).rejects.toMatchObject({ code: "invitation_used" });
  const events = await db.select().from(administrativeAuditEvents)
    .where(and(eq(administrativeAuditEvents.actorUserId, accepted.user.id),
      eq(administrativeAuditEvents.targetId, invite.invitation.id)));
  expect(events.map(({ action }) => action).sort()).toEqual(["invitation.accept", "invitation.verify_recipient"]);
  expect(JSON.stringify(events)).not.toContain(invite.verificationCode);
});

test("per-invitation throttling commits failed attempts and replacement has a new independent budget", async () => {
  const { issue, principal, store } = await setup();
  const invite = await issue();
  const attempts = await Promise.allSettled(Array.from({ length: 7 }, () =>
    acceptInvitation(db, { ...invite, verificationCode: "wrong", password }),
  ));
  expect(attempts.filter((result) => result.status === "rejected"
    && result.reason.code === "invitation_proof_invalid")).toHaveLength(5);
  expect(attempts.filter((result) => result.status === "rejected"
    && result.reason.code === "invitation_proof_unavailable")).toHaveLength(2);
  const [proof] = await db.select().from(invitationRecipientProofs);
  expect(proof.failedAttempts).toBe(5);
  await expect(acceptInvitation(db, { ...invite, password }))
    .rejects.toMatchObject({ code: "invitation_proof_unavailable" });

  const replacement = await reissueInvitation(db, principal, {
    storeId: store.id, invitationId: invite.invitation.id, operationKey: randomUUID(),
  });
  await expect(inspectInvitation(db, invite.token)).rejects.toMatchObject({ code: "invitation_revoked" });
  await expect(acceptInvitation(db, { ...invite, verificationCode: replacement.verificationCode, password }))
    .rejects.toMatchObject({ code: "invitation_revoked" });
  await expect(acceptInvitation(db, { ...replacement, verificationCode: invite.verificationCode, password }))
    .rejects.toMatchObject({ code: "invitation_proof_invalid" });
  await expect(acceptInvitation(db, { ...replacement, password })).resolves.toMatchObject({ newAccount: true });
});

test("different founders cannot concurrently issue two pending invitations for the same store and email", async () => {
  const { issue, store } = await setup();
  const [otherAdmin] = await db.insert(users).values({
    email: "other-founder@example.test", passwordHash: await hashPassword(password), isPlatformAdmin: true,
  }).returning();
  const { principal } = await seedVerifiedFounder(db, otherAdmin);
  const results = await Promise.allSettled([
    issue(),
    issueInvitation(db, principal, {
      storeId: store.id, email: email.toUpperCase(), role: "member", operationKey: randomUUID(),
    }),
  ]);
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
  expect(results.find(({ status }) => status === "rejected")).toMatchObject({
    reason: { code: "invitation_pending" },
  });
  expect(await db.select().from(invitations)).toHaveLength(1);
});

test.each(["revoke", "reissue"] as const)("accept/%s races leave one committed transition", async (action) => {
  const { issue, principal, store } = await setup();
  const invite = await issue();
  const id = invite.invitation.id;
  const runAdminAction = () => action === "revoke"
    ? revokeInvitation(db, principal, id)
    : reissueInvitation(db, principal, { storeId: store.id, invitationId: id, operationKey: randomUUID() });
  const [accept, mutation] = await Promise.allSettled([
    acceptInvitation(db, { ...invite, password }),
    runAdminAction(),
  ]);
  expect([accept, mutation].filter(({ status }) => status === "fulfilled")).toHaveLength(1);

  const [stored] = await db.select().from(invitations).where(eq(invitations.id, id));
  if (accept.status === "fulfilled") {
    expect(mutation).toMatchObject({ reason: { code: "invitation_used" } });
    expect(stored.revokedAt).toBeNull();
    expect(stored.acceptedAt).not.toBeNull();
    expect(await db.select().from(memberships)).toMatchObject([{ userId: accept.value.user.id, storeId: store.id }]);
    expect(await db.select().from(invitations)).toHaveLength(1);
  } else {
    expect(accept).toMatchObject({ reason: { code: "invitation_revoked" } });
    expect(stored.revokedAt).not.toBeNull();
    expect(stored.acceptedAt).toBeNull();
    expect(await db.select().from(memberships)).toEqual([]);
    expect(await db.select().from(invitations)).toHaveLength(action === "reissue" ? 2 : 1);
  }
});

test.each(["accept", "reissue"] as const)("%s checks the PostgreSQL clock after the invitation lock wait", async (action) => {
  const { issue, principal, store } = await setup();
  const invite = await issue();
  const id = invite.invitation.id;
  await db.update(invitations).set({ expiresAt: sql`clock_timestamp() + interval '2 seconds'` })
    .where(eq(invitations.id, id));

  let contender: Promise<unknown> | undefined;
  await db.transaction(async (tx) => {
    const [locked] = await tx.select({ expiresAt: invitations.expiresAt }).from(invitations)
      .where(eq(invitations.id, id)).for("update");
    const [{ pid }] = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    const operation = action === "accept"
      ? acceptInvitation(db, { ...invite, password })
      : reissueInvitation(db, principal, { storeId: store.id, invitationId: id, operationKey: randomUUID() });
    contender = operation.then(
      () => ({ completed: true }),
      (error: unknown) => error,
    );
    let blocked = false;
    for (let attempt = 0; attempt < 100 && !blocked; attempt += 1) {
      [{ blocked }] = await tx.execute<{ blocked: boolean }>(sql`
        select exists (
          select 1 from pg_stat_activity where ${pid}::integer = any(pg_blocking_pids(pid))
        ) as blocked
      `);
      if (!blocked) await delay(10);
    }
    expect(blocked).toBe(true);
    const [{ stillPending }] = await tx.execute<{ stillPending: boolean }>(
      sql`select clock_timestamp() < ${locked.expiresAt.toISOString()}::timestamptz as "stillPending"`,
    );
    expect(stillPending).toBe(true);
    await tx.execute(sql`select pg_sleep_until(${locked.expiresAt.toISOString()}::timestamptz)`);
  });
  expect(await contender).toMatchObject({ code: "invitation_expired" });
  expect(await db.select().from(invitations)).toMatchObject([{ acceptedAt: null, revokedAt: null }]);
});

test("mandatory audit failures roll back issue, revoke, reissue, proof consumption and acceptance", async () => {
  const { issue, principal, store } = await setup();
  const original = await issue("audit@example.test");
  const revoke = () => revokeInvitation(db, principal, original.invitation.id);
  const issueInput = { storeId: store.id, email, role: "owner", operationKey: randomUUID() };
  const replaceInput = { storeId: store.id, invitationId: original.invitation.id, operationKey: randomUUID() };
  const rows = async () => Promise.all([
    db.select().from(invitations), db.select().from(invitationRecipientProofs),
    db.select().from(operationKeys), db.select().from(users), db.select().from(memberships),
    db.select().from(sessions), db.select().from(administrativeAuditEvents),
  ]);
  const before = await rows();
  const accept = () => acceptInvitation(db, { ...original, password });
  const operations = [
    ["invitation.issue", () => issueInvitation(db, principal, issueInput)],
    ["invitation.revoke", revoke],
    ["invitation.reissue", () => reissueInvitation(db, principal, replaceInput)],
    ["invitation.verify_recipient", accept],
    ["invitation.accept", accept],
  ] as const;
  for (const [action, run] of operations) {
    await db.execute(sql.raw(`alter table administrative_audit_events add constraint force_audit_failure
      check (action <> '${action}') not valid`));
    try {
      await expect(run()).rejects.toMatchObject({ cause: { constraint_name: "force_audit_failure" } });
      expect(await rows()).toEqual(before);
    } finally {
      await db.execute(sql`alter table administrative_audit_events drop constraint force_audit_failure`);
    }
  }

  const replacement = await reissueInvitation(db, principal, replaceInput);
  expect(replacement.replayed).toBe(false);
  expect(await issueInvitation(db, principal, issueInput)).toMatchObject({ replayed: false });
  expect(await acceptInvitation(db, { ...replacement, password })).toMatchObject({ newAccount: true });
});


test("invitation lifecycle works under least-privilege runtime grants", async () => {
  const { founder, principal, store } = await setup();
  const role = sql.identifier(`invite_runtime_${randomUUID().replaceAll("-", "")}`);
  const client = postgres(isolated.url, { max: 1, prepare: false });
  const runtime = drizzle(client, { schema });
  await db.execute(sql`create role ${role}`);
  try {
    await db.execute(sql`grant usage on schema public to ${role}`);
    await db.execute(sql`grant select, insert, update on users, sessions, invitations to ${role}`);
    await db.execute(sql`grant select, update on stores, founder_mfa_factors to ${role}`);
    await db.execute(sql`grant select, insert on memberships, operation_keys, administrative_audit_events to ${role}`);
    await db.execute(sql`grant select, insert, delete on invitation_recipient_proofs to ${role}`);
    await db.execute(sql`grant update (failed_attempts) on invitation_recipient_proofs to ${role}`);
    await runtime.execute(sql`set role ${role}`);
    const [privileges] = await runtime.execute<{ hash_update: boolean; truncate: boolean; failed_update: boolean }>(sql`
      select has_column_privilege(current_user, 'invitation_recipient_proofs', 'code_hash', 'UPDATE') as hash_update,
             has_table_privilege(current_user, 'invitation_recipient_proofs', 'TRUNCATE') as truncate,
             has_column_privilege(current_user, 'invitation_recipient_proofs', 'failed_attempts', 'UPDATE') as failed_update
    `);
    expect(privileges).toEqual({ hash_update: false, truncate: false, failed_update: true });

    const issued = await issueInvitation(runtime, principal, {
      storeId: store.id, email, role: "owner", operationKey: randomUUID(),
    });
    await expect(acceptInvitation(runtime, { ...issued, verificationCode: "wrong", password }))
      .rejects.toMatchObject({ code: "invitation_proof_invalid" });
    const replacement = await reissueInvitation(runtime, principal, {
      storeId: store.id, invitationId: issued.invitation.id, operationKey: randomUUID(),
    });
    await expect(acceptInvitation(runtime, { ...issued, password })).rejects.toMatchObject({ code: "invitation_revoked" });
    await expect(acceptInvitation(runtime, { ...replacement, password })).resolves.toMatchObject({ newAccount: true });
    const legacyToken = generateOpaqueToken();
    const [legacy] = await db.insert(invitations).values({
      storeId: store.id, email: "legacy-runtime@example.test", role: "member", tokenHash: hashToken(legacyToken),
      createdBy: founder.id, expiresAt: new Date(Date.now() + 3_600_000),
    }).returning({ id: invitations.id });
    await expect(prepareInvitationRecipient(runtime, principal, {
      storeId: store.id, invitationId: legacy.id, operationKey: randomUUID(),
    })).resolves.toMatchObject({ verificationCode: expect.stringMatching(/^[a-f0-9]{32}$/) });
    await expect(revokeInvitation(runtime, principal, legacy.id)).resolves.toMatchObject({ status: "revoked" });
  } finally {
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});

function useDiscoveryStage() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  vi.stubEnv("RENDER_SERVICE_ID", "srv-dcj6akuc6qcc73af6skg");
  vi.stubEnv("APP_ORIGIN", "https://nokmel-rnd02c-staging.onrender.com");
}

test("a verified Founder owner invitation permits lazy enrollment without binding a Telegram actor", async () => {
  const { founder, issue, store } = await setup();
  const invite = await issue();
  useDiscoveryStage();
  try {
    await expect(acceptInvitation(db, { ...invite, password, verificationCode: "wrong" }))
      .rejects.toMatchObject({ code: "invitation_proof_invalid" });
    expect(await db.select().from(managedBotEnrollments)).toEqual([]);
    const accepted = await acceptInvitation(db, { ...invite, password });
    expect(await db.select().from(managedBotEnrollments)).toEqual([]);
    await db.transaction(tx => ensureStagingInviteEnrollment(tx, accepted.store.id, accepted.user.id, new Date()));
    expect(await db.select().from(managedBotEnrollments)).toMatchObject([{
      storeId: store.id, ownerId: accepted.user.id, approvedBy: founder.id, status: "active",
      telegramUserId: null, revokedAt: null,
    }]);
  } finally { vi.unstubAllEnvs(); }
});

test("a member invitation never grants managed bot enrollment on discovery Stage", async () => {
  const { principal, store } = await setup();
  const invite = await issueInvitation(db, principal, {
    storeId: store.id, email, role: "member", operationKey: randomUUID(),
  });
  useDiscoveryStage();
  try {
    const accepted = await acceptInvitation(db, { ...invite, password });
    await db.transaction(tx => ensureStagingInviteEnrollment(tx, accepted.store.id, accepted.user.id, new Date()));
    expect(await db.select().from(managedBotEnrollments)).toEqual([]);
  } finally { vi.unstubAllEnvs(); }
});

test.each(["wrong service", "Production", "wrong origin"] as const)("automatic enrollment is isolated: %s", async (variant) => {
  const { issue } = await setup();
  const invite = await issue();
  useDiscoveryStage();
  if (variant === "wrong service") vi.stubEnv("RENDER_SERVICE_ID", "srv-other");
  if (variant === "Production") vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
  if (variant === "wrong origin") vi.stubEnv("APP_ORIGIN", "https://other.onrender.com");
  try {
    const accepted = await acceptInvitation(db, { ...invite, password });
    await db.transaction(tx => ensureStagingInviteEnrollment(tx, accepted.store.id, accepted.user.id, new Date()));
    expect(await db.select().from(managedBotEnrollments)).toEqual([]);
  } finally { vi.unstubAllEnvs(); }
});

test("an owner invitation does not restore an explicitly revoked enrollment", async () => {
  const { founder, issue, store } = await setup();
  const invite = await issue();
  const now = new Date();
  await db.insert(managedBotEnrollments).values({
    storeId: store.id, ownerId: founder.id, approvedBy: founder.id,
    status: "revoked", approvedAt: now, reviewedAt: now, revokedAt: now,
  });
  useDiscoveryStage();
  try {
    const accepted = await acceptInvitation(db, { ...invite, password });
    await db.transaction(tx => ensureStagingInviteEnrollment(tx, accepted.store.id, accepted.user.id, new Date()));
    expect(await db.select().from(managedBotEnrollments)).toMatchObject([{
      storeId: store.id, ownerId: founder.id, status: "revoked",
    }]);
  } finally { vi.unstubAllEnvs(); }
});

test("an owner who accepted a Founder invitation before the change can enroll on first link without a second approval", async () => {
  const { founder, issue, store } = await setup();
  const invite = await issue();
  const accepted = await acceptInvitation(db, { ...invite, password });
  expect(await db.select().from(managedBotEnrollments)).toEqual([]);
  useDiscoveryStage();
  try {
    await expect(db.transaction(tx => pendingStagingInviteEnrollment(tx, store.id, accepted.user.id)))
      .resolves.toMatchObject({ createdBy: founder.id });
    expect(await db.select().from(managedBotEnrollments)).toEqual([]);
    await db.transaction(tx => ensureStagingInviteEnrollment(tx, accepted.store.id, accepted.user.id, new Date()));
    expect(await db.select().from(managedBotEnrollments)).toMatchObject([{
      storeId: store.id, ownerId: accepted.user.id, approvedBy: founder.id,
      status: "active", telegramUserId: null,
    }]);
    await db.update(managedBotEnrollments).set({ status: "revoked", revokedAt: new Date() })
      .where(eq(managedBotEnrollments.storeId, store.id));
    await db.transaction(tx => ensureStagingInviteEnrollment(tx, accepted.store.id, accepted.user.id, new Date()));
    expect(await db.select().from(managedBotEnrollments)).toMatchObject([{ status: "revoked" }]);
  } finally { vi.unstubAllEnvs(); }
});

test("a member or an uninvited owner cannot grandfather a managed bot enrollment", async () => {
  const { principal, store } = await setup();
  const invite = await issueInvitation(db, principal, { storeId: store.id, email, role: "member", operationKey: randomUUID() });
  const accepted = await acceptInvitation(db, { ...invite, password });
  useDiscoveryStage();
  try {
    await db.transaction(tx => ensureStagingInviteEnrollment(tx, accepted.store.id, accepted.user.id, new Date()));
    expect(await db.select().from(managedBotEnrollments)).toEqual([]);
    // Even an owner membership alone is not proof of an accepted owner invitation.
    await db.update(memberships).set({ role: "owner" }).where(eq(memberships.userId, accepted.user.id));
    await db.transaction(tx => ensureStagingInviteEnrollment(tx, accepted.store.id, accepted.user.id, new Date()));
    expect(await db.select().from(managedBotEnrollments)).toEqual([]);
  } finally { vi.unstubAllEnvs(); }
});

test.each(["staging", "production"] as const)("Discovery %s one-step invitation, merchant-owned setup/launch and Founder suspension", async(environment)=>{
  const {principal} = await setup();
  const key=randomUUID();
  await expect(inviteDiscoveryOwner(db,principal,{email,operationKey:key})).rejects.toMatchObject({code:"not_found"});
  try{
    if (environment === "staging") {
      useDiscoveryStage();
      await expect(inviteDiscoveryOwner(db,principal,{email,operationKey:key})).rejects.toMatchObject({code:"not_found"});
      vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE","discovery");
    } else {
      for (const [key,value] of Object.entries({
        NODE_ENV:"production",NOKMEL_DEPLOYMENT_ENV:"production",NOKMEL_STAGING_ACCESS_ENABLED:"false",
        RENDER_SERVICE_ID:"srv-production123",NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID:"srv-production123",
        APP_ORIGIN:"https://production.example.test",NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN:"https://production.example.test",
      })) vi.stubEnv(key,value);
      await expect(inviteDiscoveryOwner(db,principal,{email,operationKey:key})).rejects.toMatchObject({code:"not_found"});
      vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_ENABLED","true");
    }
    const first=await inviteDiscoveryOwner(db,principal,{email,operationKey:key});
    const replay=await inviteDiscoveryOwner(db,principal,{email,operationKey:key});
    expect(replay).toMatchObject({replayed:true,token:null,store:{id:first.store.id}});
    expect(await inspectInvitation(db,first.token)).toMatchObject({selfSetup:true});
    await expect(acceptInvitation(db,{...first,password})).rejects.toMatchObject({code:"invalid_input"});
    const accepted=await acceptInvitation(db,{...first,password,storeName:"My own store"});
    expect(accepted.store).toEqual({id:first.store.id,name:"My own store"});
    const merchant=await authenticateSession(db,accepted.session.sessionToken);
    expect(merchant).not.toBeNull();
    const storeId=first.store.id;
    expect(await db.select().from(stores).where(eq(stores.id,storeId))).toMatchObject([
      {status:"active",orderIntakeEnabled:true,orderIntakeRevision:1},
    ]);
    await expect(launchDiscoveryStore(db,merchant!,storeId,randomUUID())).resolves.toEqual({status:"active",changed:false});
    // The accepted invitation already grants lazy managed enrollment; no second approval.
    await db.transaction(async tx=>ensureStagingInviteEnrollment(tx,storeId,accepted.user.id,new Date()));
    expect(await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId,storeId)))
      .toMatchObject([{ownerId:accepted.user.id,status:"active"}]);
    await db.update(stores).set({greetingAr:"أهلًا",greetingEn:"Hello",supportPhone:"+201000000001"}).where(eq(stores.id,storeId));
    await db.insert(channelConnections).values({storeId,linkedByUserId:accepted.user.id,providerBotId:"900011",botUsername:"fixture_store_bot",status:"active",botTokenCiphertext:"fixture",webhookSecretHash:"fixture",webhookSecretCiphertext:"fixture",webhookUrl:"https://example.test/fixture",activatedAt:new Date(),providerVerifiedAt:new Date()});
    const [category]=await db.insert(categories).values({storeId,slug:"tea",nameAr:"شاي",nameEn:"Tea"}).returning();
    const [product]=await db.insert(products).values({storeId,categoryId:category.id,slug:"tea",nameAr:"شاي",nameEn:"Tea",status:"published",createdBy:accepted.user.id}).returning();
    const [sku]=await db.insert(productSkus).values({storeId,productId:product.id,code:"tea",priceMinor:100}).returning();
    await db.insert(inventory).values({storeId,skuId:sku.id,onHand:2});
    await expect(launchDiscoveryStore(db,merchant!,storeId,randomUUID())).resolves.toEqual({status:"active",changed:false});
    await expect(changeStoreControl(db,principal,{storeId,command:"pause",expectedRevision:1,operationKey:randomUUID()})).resolves.toMatchObject({store:{acceptingNewOrders:false}});
    await expect(launchDiscoveryStore(db,merchant!,storeId,randomUUID())).rejects.toMatchObject({code:"forbidden"});
    await expect(changeStoreControl(db,principal,{storeId,command:"suspend",expectedRevision:2,operationKey:randomUUID()})).resolves.toMatchObject({store:{lifecycleStatus:"suspended",acceptingNewOrders:false}});
    await expect(launchDiscoveryStore(db,merchant!,storeId,randomUUID())).rejects.toMatchObject({code:"forbidden"});
    await expect(changeStoreControl(db,principal,{storeId,command:"restore",expectedRevision:3,operationKey:randomUUID()})).resolves.toMatchObject({store:{lifecycleStatus:"draft",acceptingNewOrders:false}});
    await expect(launchDiscoveryStore(db,merchant!,storeId,randomUUID())).resolves.toEqual({status:"active",changed:true});
    await expect(inviteDiscoveryOwner(db,principal,{email,operationKey:randomUUID()})).rejects.toMatchObject({code:"starter_store_limit"});
    expect((await db.select().from(stores)).length).toBe(2); // setup's old store + accepted store; failed invitation rolled back.
  }finally{vi.unstubAllEnvs();}
});


test.each(["staging", "production"] as const)("Discovery %s link-only invitation creates a fresh account; replacement revokes the old code and keeps the same draft", async (environment) => {
  const { principal } = await setup();
  if (environment === "staging") {
    useDiscoveryStage();
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "discovery");
  } else {
    for (const [key, value] of Object.entries({
      NODE_ENV: "production", NOKMEL_DEPLOYMENT_ENV: "production", NOKMEL_STAGING_ACCESS_ENABLED: "false",
      RENDER_SERVICE_ID: "srv-production123", NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID: "srv-production123",
      APP_ORIGIN: "https://production.example.test", NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN: "https://production.example.test",
      NOKMEL_PRODUCTION_DISCOVERY_ENABLED: "true",
    })) vi.stubEnv(key, value);
  }
  try {
    const old = await inviteDiscoveryOwner(db, principal, { email, operationKey: randomUUID() });
    const key = randomUUID();
    const link = await issueDiscoveryLinkInvitation(db, principal, {
      storeId: old.store.id, previousInvitationId: old.invitation.id, operationKey: key,
    });
    expect(link.verificationCode).toBeNull();
    expect(await inspectInvitation(db, link.token)).toMatchObject({ linkOnly: true, selfSetup: true, email: "", accountExists: false });
    await expect(inspectInvitation(db, old.token)).rejects.toMatchObject({ code: "invitation_revoked" });
    await expect(issueDiscoveryLinkInvitation(db, principal, { storeId: old.store.id, previousInvitationId: old.invitation.id, operationKey: key })).resolves.toMatchObject({ replayed: true, token: null });
    await expect(acceptInvitation(db, { token: link.token, password, storeName: "New shop" })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(acceptInvitation(db, { token: link.token, password, email: "invitation-founder@example.test", storeName: "New shop" })).rejects.toMatchObject({ code: "forbidden" });
    const accepted = await acceptInvitation(db, { token: link.token, password, email: "selected@example.test", storeName: "New shop" });
    expect(accepted.user.email).toBe("selected@example.test");
    expect(accepted.store).toEqual({ id: old.store.id, name: "New shop" });
    expect(await db.select().from(stores).where(eq(stores.id, old.store.id))).toMatchObject([{ status: "active", orderIntakeEnabled: true, orderIntakeRevision: 1 }]);
    await expect(acceptInvitation(db, { token: link.token, password, email: "another@example.test", storeName: "Other" })).rejects.toMatchObject({ code: "invitation_used" });
    const audit = await db.select().from(administrativeAuditEvents).where(eq(administrativeAuditEvents.targetId, link.invitation.id));
    expect(audit.map(event => event.action)).not.toContain("invitation.verify_recipient");
    expect(audit.map(event => event.action)).toContain("invitation.accept");
    const other = await inviteDiscoveryOwner(db, principal, { operationKey: randomUUID() });
    await expect(acceptInvitation(db, { token: other.token, password, email: "selected@example.test", storeName: "Duplicate" })).rejects.toMatchObject({ code: "conflict" });
    const expired = await inviteDiscoveryOwner(db, principal, { operationKey: randomUUID() });
    await db.update(invitations).set({ expiresAt: new Date(0) }).where(eq(invitations.id, expired.invitation.id));
    await expect(acceptInvitation(db, { token: expired.token, password, email: "expired@example.test", storeName: "Expired" })).rejects.toMatchObject({ code: "invitation_expired" });
    await revokeInvitation(db, principal, other.invitation.id);
    await expect(acceptInvitation(db, { token: other.token, password, email: "other@example.test", storeName: "Revoked" })).rejects.toMatchObject({ code: "invitation_revoked" });
  } finally { vi.unstubAllEnvs(); }
});

test("Discovery bearer links are single use even with different emails and fail closed without their durable marker", async () => {
  const { principal } = await setup();
  useDiscoveryStage();
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "discovery");
  try {
    const issued = await inviteDiscoveryOwner(db, principal, { operationKey: randomUUID() });
    const claimed = await Promise.allSettled(["one@example.test", "two@example.test"].map(email =>
      acceptInvitation(db, { token: issued.token, password, email, storeName: "Claimed" })));
    expect(claimed.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(await db.select().from(memberships).where(eq(memberships.storeId, issued.store.id))).toHaveLength(1);
    const unmarked = await inviteDiscoveryOwner(db, principal, { operationKey: randomUUID() });
    await db.delete(operationKeys).where(and(eq(operationKeys.operation, "discovery.owner.invitation.link"), eq(operationKeys.key, unmarked.invitation.id)));
    await expect(inspectInvitation(db, unmarked.token)).rejects.toMatchObject({ code: "invitation_invalid" });
    await expect(acceptInvitation(db, { token: unmarked.token, password, email: "bad@example.test", storeName: "Bad" })).rejects.toMatchObject({ code: "invitation_invalid" });
  } finally { vi.unstubAllEnvs(); }
});
