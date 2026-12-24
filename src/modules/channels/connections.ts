import { isManagerChildRow } from "./manager-identities";
import { and, desc, eq } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import {
  channelConnections,
  channelLinkAttempts,
  type ChannelConnection,
  type ChannelLinkAttempt,
} from "@/db/schema";
import {
  AppError,
  assertUuid,
  isMerchantWriter,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { decryptChannelSecret } from "./secret-box";

export type TelegramCandidate = {
  username: string | null;
  displayName: string | null;
  telegramUserId: string;
};

export type TelegramChannelStatus = {
  connection: {
    id: string;
    status: "linking" | "active" | "suspended";
    botUsername: string | null;
    providerBotId: string | null;
    activatedAt: Date | null;
    linkedTelegramUsername: string | null;
    buyerLink: string | null;
  } | null;
  attempt: {
    id: string;
    state: ChannelAttemptState;
    expiresAt: Date;
    deepLink: string | null;
    candidate: TelegramCandidate | null;
  } | null;
};

export async function loadConnection(
  db: Executor,
  connectionId: string,
): Promise<ChannelConnection | null> {
  const [row] = await db
    .select()
    .from(channelConnections)
    .where(eq(channelConnections.id, connectionId))
    .limit(1);
  return row ?? null;
}

export async function lockConnectionForStore(
  executor: Executor,
  storeId: string,
): Promise<ChannelConnection | null> {
  const [row] = await executor
    .select()
    .from(channelConnections)
    .where(
      and(eq(channelConnections.storeId, storeId), eq(channelConnections.provider, "telegram")),
    )
    .for("update")
    .limit(1);
  return row ?? null;
}

export function botTokenFor(connection: ChannelConnection): string {
  if (isManagerChildRow(connection)) throw new AppError("channel_bot_taken", 409);
  return decryptChannelSecret(connection.botTokenCiphertext);
}

export function webhookSecretFor(connection: ChannelConnection): string {
  return decryptChannelSecret(connection.webhookSecretCiphertext);
}

const BOT_USERNAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;

/**
 * The buyer-facing storefront link for an active, provider-verified bot. It is
 * deliberately query-free: linking attempts and confirmation codes never leave
 * the merchant area.
 */
export function buyerStoreLink(
  connection: Pick<ChannelConnection, "status" | "providerVerifiedAt" | "botUsername" | "providerBotId">,
): string | null {
  if (!connection.providerBotId || isManagerChildRow(connection) || connection.status !== "active" || !connection.providerVerifiedAt) return null;
  if (!connection.botUsername || !BOT_USERNAME_PATTERN.test(connection.botUsername)) return null;
  return `https://t.me/${connection.botUsername}`;
}

export type ChannelAttemptState =
  | "awaiting_telegram"
  | "candidate_recorded"
  | "confirmed"
  | "expired"
  | "ambiguous"
  | "superseded";

export function effectiveAttemptState(attempt: ChannelLinkAttempt, now: Date): ChannelAttemptState {
  if (
    (attempt.state === "awaiting_telegram" || attempt.state === "candidate_recorded") &&
    attempt.expiresAt.getTime() <= now.getTime()
  ) {
    return "expired";
  }
  return attempt.state;
}

function attemptStatus(
  attempt: ChannelLinkAttempt,
  connection: ChannelConnection,
  now: Date,
  canManageLink: boolean,
): NonNullable<TelegramChannelStatus["attempt"]> {
  const state: ChannelAttemptState = effectiveAttemptState(attempt, now);
  let deepLink: string | null = null;
  if (
    canManageLink && !isManagerChildRow(connection) &&
    (state === "awaiting_telegram" || state === "candidate_recorded") &&
    attempt.secretCiphertext &&
    connection.botUsername
  ) {
    try {
      deepLink = `https://t.me/${connection.botUsername}?start=${decryptChannelSecret(attempt.secretCiphertext)}`;
    } catch {
      deepLink = null;
    }
  }
  const candidate =
    canManageLink && attempt.candidateTelegramUserId && attempt.candidateChatId
      ? {
          telegramUserId: attempt.candidateTelegramUserId,
          username: attempt.candidateUsername,
          displayName: attempt.candidateDisplayName,
        }
      : null;
  return {
    id: attempt.id,
    state,
    expiresAt: attempt.expiresAt,
    deepLink,
    candidate,
  };
}

export async function getTelegramChannelStatus(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  now = new Date(),
): Promise<TelegramChannelStatus> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(
      and(eq(channelConnections.storeId, storeId), eq(channelConnections.provider, "telegram")),
    )
    .limit(1);
  if (!connection || (connection.status === "suspended" && !connection.providerBotId)) {
    return { connection: null, attempt: null };
  }
  const [attempt] = await db
    .select()
    .from(channelLinkAttempts)
    .where(eq(channelLinkAttempts.connectionId, connection.id))
    .orderBy(desc(channelLinkAttempts.createdAt), desc(channelLinkAttempts.id))
    .limit(1);
  return {
    connection: {
      id: connection.id,
      status: connection.status,
      botUsername: isManagerChildRow(connection) ? null : connection.botUsername,
      providerBotId: connection.providerBotId,
      activatedAt: connection.activatedAt,
      linkedTelegramUsername: connection.linkedTelegramUsername,
      buyerLink: buyerStoreLink(connection),
    },
    attempt: attempt ? attemptStatus(attempt, connection, now, isMerchantWriter(access.role)) : null,
  };
}

export async function requireConnectionForStore(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  mode: "read" | "write",
): Promise<{ storeId: string; connection: ChannelConnection | null }> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, mode);
  const [connection] = await db
    .select()
    .from(channelConnections)
    .where(
      and(eq(channelConnections.storeId, storeId), eq(channelConnections.provider, "telegram")),
    )
    .limit(1);
  return { storeId, connection: connection ?? null };
}

export function assertConnectionReady(connection: ChannelConnection | null): ChannelConnection {
  if (!connection) throw new AppError("not_found", 404);
  return connection;
}
