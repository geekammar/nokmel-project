import { and, eq } from "drizzle-orm";
import { channelConnections, managedBotAttempts, notificationBots, providerBotClaims } from "@/db/schema";
import type { Executor } from "@/db/types";

// An undated managed_bot update can be a creation, token change or owner
// change. Keep it as a suggestion, never as a proven child or provisioning
// authority. The existing start marker provides the short-lived event fence.
const candidatePattern = /^candidate:((?:sent:|ambiguous:)?\d+):(?:(\d+):(\d+):([a-z][a-z0-9_]{1,28}bot)|multiple)$/;
export function parseManagedCreationCandidate(raw: string | null) {
  const match = raw && candidatePattern.exec(raw);
  return match ? { proof: match[1], updateId: match[2] ?? null, botId: match[3] ?? null, username: match[4] ?? null } : null;
}

export function freshManagedCreationProof(raw: string | null, updateId: string) {
  const proof = parseManagedCreationCandidate(raw)?.proof ?? raw;
  const match = proof && /^(?:(?:sent:|ambiguous:)?(\d+)|pending:(\d+):\d+)$/.exec(proof);
  if (!match) return false;
  const start = Number(match[1] ?? match[2]);
  const event = Number(updateId);
  return Number.isSafeInteger(start) && Number.isSafeInteger(event) && event > start;
}

export function creationCandidateMarker(raw: string, event: { updateId: string; botId: string; username: string }) {
  const prior = parseManagedCreationCandidate(raw);
  const proof = prior?.proof ?? raw.replace(/^pending:(\d+):\d+$/, "ambiguous:$1");
  if (prior && (prior.botId !== event.botId || prior.username !== event.username)) return `candidate:${proof}:multiple`;
  return `candidate:${proof}:${event.updateId}:${event.botId}:${event.username}`;
}

// Check the durable claim and both connection lanes, including legacy rows.
// The global unique child/username indices remain the final race fence.
export async function unreservedManagedCreationBot(db: Executor, botId: string, username: string, attemptId?: string) {
  const [child] = await db.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(eq(managedBotAttempts.childBotId, botId)).limit(1);
  const [name] = await db.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(eq(managedBotAttempts.suggestedUsername, username)).limit(1);
  const [claim] = await db.select({ id: providerBotClaims.providerBotId }).from(providerBotClaims).where(and(eq(providerBotClaims.provider, "telegram"), eq(providerBotClaims.providerBotId, botId))).limit(1);
  const [storefront] = await db.select({ id: channelConnections.id }).from(channelConnections).where(and(eq(channelConnections.provider, "telegram"), eq(channelConnections.providerBotId, botId))).limit(1);
  const [merchant] = await db.select({ id: notificationBots.id }).from(notificationBots).where(and(eq(notificationBots.provider, "telegram"), eq(notificationBots.providerBotId, botId))).limit(1);
  return !child && (!name || name.id === attemptId) && !claim && !storefront && !merchant;
}
