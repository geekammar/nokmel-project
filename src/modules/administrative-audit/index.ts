import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import {
  administrativeAuditAction,
  administrativeAuditEvents,
  administrativeAuditOutcome,
  administrativeAuditReason,
  commercialEvidence,
  discoveryProfiles,
  invitations,
  stores,
  users,
} from "@/db/schema";
import type { Transaction } from "@/db/types";
import { assertUuid, type Principal } from "@/modules/identity";

type Action = (typeof administrativeAuditAction.enumValues)[number];
type InvitationAction = Extract<Action, `invitation.${string}`>;
type StoreAction = Extract<Action, `store.${string}`>;
type DiscoveryAction = Extract<Action, `discovery.${string}`>;
type DiscoveryAssociation = "discovery.link" | "discovery.unlink";
type DiscoveryCommercial = Extract<Action, `discovery.commercial.${string}`>;
type IssueAction = "invitation.issue" | "invitation.reissue";
type KeyedInvitationAction = IssueAction | "invitation.prepare_recipient";

export type AdministrativeAuditEvent = {
  actorUserId: Principal["userId"];
  targetId: string;
  outcome: (typeof administrativeAuditOutcome.enumValues)[number];
  reason: (typeof administrativeAuditReason.enumValues)[number];
  correlationId?: string;
  operationId?: string;
} & (
  | { action: Exclude<Action, InvitationAction | StoreAction | DiscoveryAction> }
  | { action: StoreAction; operationId: string }
  | { action: DiscoveryAssociation; discoveryStoreId: string; operationId: string }
  | { action: DiscoveryCommercial; discoveryEvidenceId: string; operationId: string }
  | { action: Exclude<DiscoveryAction, DiscoveryAssociation | DiscoveryCommercial>; operationId: string }
  | { action: Exclude<InvitationAction, KeyedInvitationAction>; storeId: string }
  | { action: Exclude<KeyedInvitationAction, "invitation.reissue">; storeId: string; operationId: string }
  | { action: "invitation.reissue"; storeId: string; operationId: string; previousInvitationId: string }
);

/** Await in the authorized mutation's transaction and let any error abort it. */
export async function appendAdministrativeAudit(
  tx: Transaction,
  event: AdministrativeAuditEvent,
): Promise<void> {
  if (!event || !administrativeAuditAction.enumValues.includes(event.action)
    || !administrativeAuditOutcome.enumValues.includes(event.outcome)
    || !administrativeAuditReason.enumValues.includes(event.reason)) {
    throw new Error("Invalid administrative audit event.");
  }

  const { action, outcome, reason } = event;
  const storeAction = action.startsWith("store.");
  const discoveryAction = action.startsWith("discovery.");
  const discoveryAssociation = action === "discovery.link" || action === "discovery.unlink";
  const discoveryCommercial = action.startsWith("discovery.commercial.");
  const reissue = event.action === "invitation.reissue";
  const issue = event.action === "invitation.issue" || reissue;
  const fields = new Set(["action", "outcome", "reason", "actorUserId", "targetId", "correlationId", "operationId"]);
  if (action.startsWith("invitation.")) fields.add("storeId");
  if (discoveryAssociation) fields.add("discoveryStoreId");
  if (discoveryCommercial) fields.add("discoveryEvidenceId");
  if (reissue) fields.add("previousInvitationId");
  if (Reflect.ownKeys(event).some((key) => typeof key !== "string" || !fields.has(key))) {
    throw new Error("Unexpected administrative audit field.");
  }

  const actorUserId = assertUuid(event.actorUserId, "actorUserId");
  const targetId = assertUuid(event.targetId, "targetId");
  const correlationId = event.correlationId === undefined ? null : assertUuid(event.correlationId, "correlationId");
  const operationId = storeAction || discoveryAction || issue || action === "invitation.prepare_recipient" || event.operationId !== undefined
    ? assertUuid(event.operationId, "operationId")
    : null;
  const previousInvitationId = reissue ? assertUuid(event.previousInvitationId, "previousInvitationId") : null;
  if (previousInvitationId === targetId) throw new Error("Administrative audit replacement must be a different invitation.");

  const [actor] = await tx.select({ id: users.id }).from(users).where(eq(users.id, actorUserId)).for("share");
  if (!actor) throw new Error("Administrative audit actor does not exist.");

  let storeId: string | null = null;
  let discoveryStoreId: string | null = null;
  let discoveryEvidenceId: string | null = null;
  let invitationRole: (typeof invitations.$inferSelect)["role"] | null = null;
  if (action.startsWith("invitation.")) {
    storeId = assertUuid("storeId" in event ? event.storeId : undefined, "storeId");
    const ids = previousInvitationId ? [targetId, previousInvitationId] : [targetId];
    const scopedInvitations = await tx.select({ id: invitations.id, role: invitations.role }).from(invitations)
      .where(and(eq(invitations.storeId, storeId), inArray(invitations.id, ids))).for("share");
    const target = scopedInvitations.find(({ id }) => id === targetId);
    if (!target || scopedInvitations.length !== ids.length) {
      throw new Error("Administrative audit target is outside its store scope.");
    }
    if (issue) invitationRole = target.role;
  } else if (storeAction) {
    storeId = targetId;
    const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, targetId)).for("share");
    if (!store) throw new Error("Administrative audit store target does not exist.");
  } else if (discoveryAction) {
    const [profile] = await tx.select({ storeId: discoveryProfiles.storeId, archivedAt: discoveryProfiles.archivedAt })
      .from(discoveryProfiles).where(eq(discoveryProfiles.id, targetId));
    if (!profile) throw new Error("Administrative audit discovery target does not exist.");
    if (discoveryAssociation) {
      discoveryStoreId = assertUuid("discoveryStoreId" in event ? event.discoveryStoreId : undefined, "discoveryStoreId");
      const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, discoveryStoreId));
      if (!store || profile.storeId !== discoveryStoreId) {
        throw new Error("Administrative audit discovery store is outside its association scope.");
      }
    }
    if ((action === "discovery.archive" && !profile.archivedAt) || (action === "discovery.restore" && profile.archivedAt)) {
      throw new Error("Administrative audit discovery lifecycle mismatch.");
    }
    if (discoveryCommercial) {
      discoveryEvidenceId = assertUuid("discoveryEvidenceId" in event ? event.discoveryEvidenceId : undefined, "discoveryEvidenceId");
      const [record] = await tx.select({ recordType: commercialEvidence.recordType, supersedesId: commercialEvidence.supersedesId })
        .from(commercialEvidence).where(and(eq(commercialEvidence.id, discoveryEvidenceId),
          eq(commercialEvidence.profileId, targetId), eq(commercialEvidence.createdBy, actorUserId)));
      if (!record || action !== (record.supersedesId ? "discovery.commercial.correct" : `discovery.commercial.${record.recordType}`)) {
        throw new Error("Administrative audit discovery evidence is outside its profile scope.");
      }
    }
  } else if (targetId !== actorUserId) {
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, targetId)).for("share");
    if (!user) throw new Error("Administrative audit user target does not exist.");
  }

  await tx.insert(administrativeAuditEvents).values({
    actorUserId, action, targetId, storeId, outcome, reason, correlationId, operationId,
    invitationRole, previousInvitationId, discoveryStoreId, discoveryEvidenceId,
  });
}
