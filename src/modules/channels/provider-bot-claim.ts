import { usesHostedStagingTelegramBoundary } from "@/shared/staging-telegram";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { channelConnections, notificationBots, providerBotClaims } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { AppError } from "../identity";
import { decryptChannelSecret, hashChannelSecret } from "./secret-box";
import { TelegramProviderError } from "./telegram-provider";

export type ProviderBotClaimRole = "storefront" | "merchant";
export type ProviderBotClaimPhase = "reserved" | "mutating" | "completed" | "uncertain";

/** Diagnostic/recovery lease duration for an in-flight setWebhook mutation. */
export const CLAIM_IN_FLIGHT_LEASE_MS = 30_000;

export type ClaimReservation = {
  claimNonce: string;
  configFingerprint: string;
  priorPhase: ProviderBotClaimPhase | "none";
  priorUnresolved: boolean;
};

/**
 * Numeric Telegram bot IDs of the configured manager identities.
 *
 * Manager credentials are never fetched through `managedBotConfig` here: manual
 * linking must keep working while managed bots are disabled, and a claim must
 * never fail because of an unrelated configuration error. The IDs are derived
 * defensively from the raw environment tokens.
 */
export function configuredManagerBotIds(): Set<string> {
  const ids = new Set<string>();
  for (const name of [
    "TELEGRAM_STOREFRONT_MANAGER_TOKEN",
    "TELEGRAM_MERCHANT_MANAGER_TOKEN",
  ] as const) {
    const token = process.env[name]?.trim();
    if (!token) continue;
    const botId = token.split(":")[0];
    if (/^\d{5,20}$/.test(botId ?? "")) ids.add(botId as string);
  }
  return ids;
}

/**
 * Canonical SHA-256 fingerprint of the complete Telegram `setWebhook` mutation
 * tuple: provider, role, store, target row, URL, secret hash, allowed_updates,
 * and drop_pending_updates=false. Matches migration 0032's SQL formula.
 */
export function webhookConfigFingerprint(input: {
  provider?: "telegram";
  role: ProviderBotClaimRole;
  storeId: string;
  targetRowId: string;
  webhookUrl: string;
  webhookSecretHash: string;
  allowWidgetQueries: boolean;
}): string {
  const provider = input.provider ?? "telegram";
  const allowed = input.allowWidgetQueries
    ? "message,callback_query,widget_query"
    : "message,callback_query";
  const canonical = [
    provider,
    input.role,
    input.storeId,
    input.targetRowId,
    input.webhookUrl,
    input.webhookSecretHash,
    allowed,
    "drop_pending=false",
  ].join("\n");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/**
 * In `telegram-api.ts`, `provider_rejected` (HTTP 4xx with `{ ok: false }`) and
 * `provider_unavailable` (HTTP 429 with `{ ok: false }`) are only raised when
 * Telegram returned a structured rejection without applying the webhook.
 * Network timeouts, 5xx responses, malformed payloads (`ambiguous`) and
 * unexpected exceptions are treated as uncertain external effects.
 */
export function isDefinitePreEffectRejection(error: unknown): error is TelegramProviderError {
  return (
    error instanceof TelegramProviderError &&
    (error.code === "provider_rejected" || error.code === "provider_unavailable")
  );
}

function takenCode(role: ProviderBotClaimRole) {
  return role === "storefront" ? "channel_bot_taken" : "notification_bot_taken";
}

function targetTable(role: ProviderBotClaimRole) {
  return role === "storefront" ? channelConnections : notificationBots;
}

/**
 * Validates incoming bot claim availability before rewriting the target row,
 * supports exact-config same-bot recovery without minting a new secret when
 * an evidenced claim matches the linking row, and handles any existing
 * `provider_bot_id` on the target row while preserving sticky uncertainty.
 *
 * Caller MUST hold a `FOR UPDATE` lock on `existingRow` when non-null.
 */
export async function prepareTargetRowClaim(
  tx: Transaction,
  input: {
    role: ProviderBotClaimRole;
    storeId: string;
    existingRow: {
      id: string;
      status: string;
      providerBotId: string | null;
      webhookUrl: string;
      webhookSecretHash: string;
      webhookSecretCiphertext: string;
    } | null;
    expectedWebhookUrl: string;
    incomingBotId: string | null;
    allowWidgetQueries: boolean;
    allowExactConfigRecovery: boolean;
    rotate?: boolean;
    reason: string;
    now: Date;
  },
): Promise<{ reuseExistingWebhookConfig: boolean }> {
  const taken = takenCode(input.role);
  const own = targetTable(input.role);
  const other = targetTable(input.role === "storefront" ? "merchant" : "storefront");
  let canReuseExactConfig = false;

  if (input.incomingBotId && /^[0-9]{1,20}$/.test(input.incomingBotId)) {
    if (configuredManagerBotIds().has(input.incomingBotId)) {
      throw new AppError(taken, 409);
    }

    const [claim] = await tx
      .select()
      .from(providerBotClaims)
      .where(
        and(
          eq(providerBotClaims.provider, "telegram"),
          eq(providerBotClaims.providerBotId, input.incomingBotId),
        ),
      )
      .for("update")
      .limit(1);

    if (
      input.allowExactConfigRecovery &&
      !input.rotate &&
      input.existingRow &&
      input.existingRow.status === "linking" &&
      input.existingRow.webhookUrl === input.expectedWebhookUrl &&
      claim &&
      claim.storeId === input.storeId &&
      claim.role === input.role &&
      claim.targetRowId === input.existingRow.id &&
      claim.configFingerprint !== null &&
      claim.allowWidgetQueries !== null &&
      (input.existingRow.providerBotId === null ||
        input.existingRow.providerBotId === input.incomingBotId) &&
      !(claim.phase === "mutating" && claim.leaseUntil.getTime() > input.now.getTime())
    ) {
      try {
        const decrypted = decryptChannelSecret(input.existingRow.webhookSecretCiphertext);
        if (hashChannelSecret(decrypted) === input.existingRow.webhookSecretHash) {
          const expectedFingerprint = webhookConfigFingerprint({
            role: input.role,
            storeId: input.storeId,
            targetRowId: input.existingRow.id,
            webhookUrl: input.existingRow.webhookUrl,
            webhookSecretHash: input.existingRow.webhookSecretHash,
            allowWidgetQueries: input.allowWidgetQueries,
          });
          if (
            expectedFingerprint === claim.configFingerprint &&
            input.allowWidgetQueries === claim.allowWidgetQueries
          ) {
            canReuseExactConfig = true;
          }
        }
      } catch {
        canReuseExactConfig = false;
      }
    }

    if (claim) {
      if (
        claim.storeId !== input.storeId ||
        claim.role !== input.role ||
        (input.existingRow && claim.targetRowId !== input.existingRow.id)
      ) {
        throw new AppError(taken, 409);
      }
      if (claim.phase === "mutating" && claim.leaseUntil.getTime() > input.now.getTime()) {
        throw new AppError("conflict", 409);
      }
      if (
        (claim.phase === "mutating" ||
          claim.phase === "uncertain" ||
          claim.unresolvedExternalEffect) &&
        !canReuseExactConfig
      ) {
        // Relinks that mint a fresh secret change config_fingerprint and are
        // forbidden while unresolved external effects remain possible.
        throw new AppError(taken, 409);
      }
    }

    const [sameRole] = await tx
      .select({ id: own.id })
      .from(own)
      .where(
        and(
          eq(own.provider, "telegram"),
          eq(own.providerBotId, input.incomingBotId),
          ...(input.existingRow ? [ne(own.id, input.existingRow.id)] : []),
        ),
      )
      .limit(1);
    if (sameRole) throw new AppError(taken, 409);

    const [otherRole] = await tx
      .select({ id: other.id })
      .from(other)
      .where(and(eq(other.provider, "telegram"), eq(other.providerBotId, input.incomingBotId)))
      .limit(1);
    if (otherRole) throw new AppError(taken, 409);
  }

  if (input.existingRow?.providerBotId) {
    if (canReuseExactConfig && input.existingRow.providerBotId === input.incomingBotId) {
      // Exact-config recovery preserves the existing claim row and any sticky
      // unresolved_external_effect marker rather than releasing or resetting it.
      return { reuseExistingWebhookConfig: true };
    }
    await handleClaimOnRowRewriteOrDisconnect(tx, {
      role: input.role,
      storeId: input.storeId,
      rowId: input.existingRow.id,
      existingProviderBotId: input.existingRow.providerBotId,
      incomingBotId: input.incomingBotId,
      reason: input.reason,
      now: input.now,
    });
  }

  return { reuseExistingWebhookConfig: canReuseExactConfig };
}

/**
 * Handles an existing row's `provider_bot_id` before the row is rewritten for
 * a new linking operation or disconnected.
 *
 * - For a same-bot rewrite (`incomingBotId === existingProviderBotId`), any
 *   in-flight mutation, uncertain phase, or sticky unresolved effect fails
 *   closed *before* rewriting the connection row so the active operation is
 *   never clobbered.
 * - For a different-bot switch (`incomingBotId !== existingProviderBotId`) or
 *   disconnect (`incomingBotId === null`), an in-flight/uncertain/unresolved
 *   claim is retained as a durable `uncertain` tombstone with
 *   `unresolvedExternalEffect = true`, while cleanly completed or pre-mutation
 *   `reserved` claims with no unresolved effect are released.
 */
export async function handleClaimOnRowRewriteOrDisconnect(
  tx: Transaction,
  input: {
    role: ProviderBotClaimRole;
    storeId: string;
    rowId: string;
    existingProviderBotId: string | null;
    incomingBotId: string | null;
    reason: string;
    now: Date;
  },
): Promise<void> {
  if (!input.existingProviderBotId) return;

  const [claim] = await tx
    .select()
    .from(providerBotClaims)
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.existingProviderBotId),
      ),
    )
    .for("update")
    .limit(1);
  if (!claim) return;

  const isSameBotRewrite =
    input.incomingBotId !== null && input.incomingBotId === input.existingProviderBotId;
  const hasUnresolved =
    claim.phase === "mutating" ||
    claim.phase === "uncertain" ||
    claim.unresolvedExternalEffect;

  if (isSameBotRewrite) {
    if (hasUnresolved) {
      throw new AppError("conflict", 409);
    }
    // Definitive pre-mutation or completed outcome with no unresolved effect:
    // safe to release before the new operation prepares a fresh secret.
    await tx
      .delete(providerBotClaims)
      .where(
        and(
          eq(providerBotClaims.provider, "telegram"),
          eq(providerBotClaims.providerBotId, input.existingProviderBotId),
          eq(providerBotClaims.claimNonce, claim.claimNonce),
        ),
      );
    return;
  }

  if (hasUnresolved) {
    await tx
      .update(providerBotClaims)
      .set({
        phase: "uncertain",
        unresolvedExternalEffect: true,
        lastErrorCode: claim.lastErrorCode ?? input.reason,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(providerBotClaims.provider, "telegram"),
          eq(providerBotClaims.providerBotId, input.existingProviderBotId),
          eq(providerBotClaims.claimNonce, claim.claimNonce),
        ),
      );
    return;
  }

  await tx
    .delete(providerBotClaims)
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.existingProviderBotId),
        eq(providerBotClaims.claimNonce, claim.claimNonce),
      ),
    );
}

/**
 * Reserves a verified numeric Telegram provider bot ID globally in
 * `provider_bot_claims` (`phase = 'reserved'`) and on the target linking row
 * *before* any `getWebhookUrl` or `setWebhook` network call.
 *
 * Must be called inside a short transaction that already holds the store and
 * target-row locks (`stores` -> `managed_bot_attempts` -> `channel_connections`/
 * `notification_bots` -> `provider_bot_claims`), never across external HTTP.
 */
async function setStagingTargetIdentity(tx: Transaction, input: {
  mode: "bind" | "clear"; role: ProviderBotClaimRole; storeId: string; rowId: string;
  providerBotId: string; nonce: string; generation: number; fingerprint: string;
}) {
  const [outcome] = await tx.execute<{ applied: boolean }>(sql`
    select nokmel_private.set_staging_telegram_target_identity(
      ${input.mode}::text, ${input.storeId}::uuid, ${input.role}::text, ${input.rowId}::uuid,
      ${input.providerBotId}::text, ${input.nonce}::uuid, ${input.generation}::integer,
      ${input.fingerprint}::text
    ) as applied
  `);
  if (!outcome?.applied) throw new AppError("conflict", 409);
}

export async function reserveProviderBotClaim(
  tx: Transaction,
  input: {
    role: ProviderBotClaimRole;
    rowId: string;
    storeId: string;
    providerBotId: string;
    botUsername: string;
    webhookUrl: string;
    webhookSecretHash: string;
    allowWidgetQueries: boolean;
    generation: number;
    now: Date;
    skipOwnRowUpdate?: boolean;
  },
): Promise<ClaimReservation> {
  const taken = takenCode(input.role);

  if (!/^[0-9]{1,20}$/.test(input.providerBotId)) {
    throw new AppError(taken, 409);
  }
  // Neither manager identity may ever be claimed as a child bot.
  if (configuredManagerBotIds().has(input.providerBotId)) {
    throw new AppError(taken, 409);
  }

  const own = targetTable(input.role);
  const other = targetTable(input.role === "storefront" ? "merchant" : "storefront");
  const configFingerprint = webhookConfigFingerprint({
    role: input.role,
    storeId: input.storeId,
    targetRowId: input.rowId,
    webhookUrl: input.webhookUrl,
    webhookSecretHash: input.webhookSecretHash,
    allowWidgetQueries: input.allowWidgetQueries,
  });

  // Verify the caller still owns the current target row configuration before
  // touching the global claim registry.
  const [lockedOwn] = await tx
    .select({ id: own.id, providerBotId: own.providerBotId })
    .from(own)
    .where(
      and(
        eq(own.id, input.rowId),
        eq(own.storeId, input.storeId),
        eq(own.webhookUrl, input.webhookUrl),
        eq(own.webhookSecretHash, input.webhookSecretHash),
        or(isNull(own.providerBotId), eq(own.providerBotId, input.providerBotId)),
        ...(input.role === "merchant"
          ? [eq(notificationBots.generation, input.generation)]
          : []),
      ),
    )
    .for("update")
    .limit(1);
  if (!lockedOwn) throw new AppError("conflict", 409);

  // Defense-in-depth against any unbackfilled row on the opposite or sibling row.
  const [sameRole] = await tx
    .select({ id: own.id })
    .from(own)
    .where(
      and(
        eq(own.provider, "telegram"),
        eq(own.providerBotId, input.providerBotId),
        ne(own.id, input.rowId),
      ),
    )
    .limit(1);
  if (sameRole) throw new AppError(taken, 409);

  const [otherRole] = await tx
    .select({ id: other.id })
    .from(other)
    .where(and(eq(other.provider, "telegram"), eq(other.providerBotId, input.providerBotId)))
    .limit(1);
  if (otherRole) throw new AppError(taken, 409);

  const claimNonce = randomUUID();
  const leaseUntil = new Date(input.now.getTime() + CLAIM_IN_FLIGHT_LEASE_MS);

  const [inserted] = await tx
    .insert(providerBotClaims)
    .values({
      provider: "telegram",
      providerBotId: input.providerBotId,
      storeId: input.storeId,
      role: input.role,
      targetRowId: input.rowId,
      claimNonce,
      webhookUrl: input.webhookUrl,
      webhookSecretHash: input.webhookSecretHash,
      allowWidgetQueries: input.allowWidgetQueries,
      configFingerprint,
      generation: input.generation,
      phase: "reserved",
      unresolvedExternalEffect: false,
      leaseUntil,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoNothing()
    .returning();

  let priorPhase: ProviderBotClaimPhase | "none" = "none";
  let priorUnresolved = false;

  if (!inserted) {
    const [existing] = await tx
      .select()
      .from(providerBotClaims)
      .where(
        and(
          eq(providerBotClaims.provider, "telegram"),
          eq(providerBotClaims.providerBotId, input.providerBotId),
        ),
      )
      .for("update")
      .limit(1);
    if (!existing) throw new AppError("conflict", 409);

    if (
      existing.storeId !== input.storeId ||
      existing.role !== input.role ||
      existing.targetRowId !== input.rowId
    ) {
      throw new AppError(taken, 409);
    }

    // Active in-flight mutation within its diagnostic lease blocks even an
    // identical retry so two workers cannot issue concurrent setWebhook calls.
    if (existing.phase === "mutating" && existing.leaseUntil.getTime() > input.now.getTime()) {
      throw new AppError("conflict", 409);
    }

    const requiresExactConfig =
      existing.phase === "uncertain" ||
      existing.phase === "mutating" ||
      existing.unresolvedExternalEffect;
    if (requiresExactConfig && existing.configFingerprint !== configFingerprint) {
      // Lease expiration or identical-retry completion NEVER authorizes an
      // incompatible webhook configuration change.
      throw new AppError(taken, 409);
    }

    priorPhase = existing.phase;
    priorUnresolved = existing.unresolvedExternalEffect;
    const nextUnresolved =
      existing.unresolvedExternalEffect ||
      existing.phase === "mutating" ||
      existing.phase === "uncertain";

    await tx
      .update(providerBotClaims)
      .set({
        claimNonce,
        webhookUrl: input.webhookUrl,
        webhookSecretHash: input.webhookSecretHash,
        allowWidgetQueries: input.allowWidgetQueries,
        configFingerprint,
        generation: input.generation,
        phase: "reserved",
        unresolvedExternalEffect: nextUnresolved,
        leaseUntil,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(providerBotClaims.provider, "telegram"),
          eq(providerBotClaims.providerBotId, input.providerBotId),
          eq(providerBotClaims.claimNonce, existing.claimNonce),
        ),
      );
  }

  if (!input.skipOwnRowUpdate) {
    const staging = usesHostedStagingTelegramBoundary();
    if (staging) {
      await setStagingTargetIdentity(tx, {
        ...input, mode: "bind", nonce: claimNonce, fingerprint: configFingerprint,
      });
    }
    const [reserved] = await tx
      .update(own)
      .set({
        ...(staging ? {} : { providerBotId: input.providerBotId }),
        botUsername: input.botUsername,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(own.id, input.rowId),
          eq(own.storeId, input.storeId),
          eq(own.webhookSecretHash, input.webhookSecretHash),
          or(isNull(own.providerBotId), eq(own.providerBotId, input.providerBotId)),
        ),
      )
      .returning({ id: own.id });
    if (!reserved) throw new AppError("conflict", 409);
  }

  return {
    claimNonce,
    configFingerprint,
    priorPhase,
    priorUnresolved,
  };
}

/**
 * Releases or restores a `'reserved'` claim when a read-only check (`getWebhookUrl`)
 * fails *before* `setWebhook` is ever invoked.
 *
 * Always locks the target connection/bot row before `provider_bot_claims` to match
 * disconnect and rewrite paths and prevent lock-order deadlocks.
 */
export async function releaseReservedClaimBeforeMutation(
  tx: Transaction,
  input: {
    role: ProviderBotClaimRole;
    rowId: string;
    storeId: string;
    providerBotId: string;
    webhookSecretHash: string;
    reservation: ClaimReservation;
    errorCode: string;
    clearOwnBotId: boolean;
    now: Date;
  },
): Promise<void> {
  const own = targetTable(input.role);
  const [ownRow] = await tx
    .select({
      id: own.id,
      webhookSecretHash: own.webhookSecretHash,
      providerBotId: own.providerBotId,
    })
    .from(own)
    .where(and(eq(own.id, input.rowId), eq(own.storeId, input.storeId)))
    .for("update")
    .limit(1);

  const [claim] = await tx
    .select()
    .from(providerBotClaims)
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
        eq(providerBotClaims.phase, "reserved"),
      ),
    )
    .for("update")
    .limit(1);
  if (
    !claim ||
    claim.storeId !== input.storeId ||
    claim.role !== input.role ||
    claim.targetRowId !== input.rowId ||
    claim.configFingerprint !== input.reservation.configFingerprint
  ) {
    return;
  }

  if (
    !claim.unresolvedExternalEffect &&
    (input.reservation.priorPhase === "none" || input.reservation.priorPhase === "reserved")
  ) {
    if (
      input.clearOwnBotId &&
      ownRow &&
      ownRow.webhookSecretHash === input.webhookSecretHash &&
      ownRow.providerBotId === input.providerBotId
    ) {
      const staging = usesHostedStagingTelegramBoundary();
      if (staging) {
        await setStagingTargetIdentity(tx, {
          ...input, mode: "clear", generation: claim.generation,
          nonce: input.reservation.claimNonce, fingerprint: input.reservation.configFingerprint,
        });
      }
      await tx
        .update(own)
        .set({
          ...(staging ? {} : { providerBotId: null }),
          botUsername: null,
          updatedAt: input.now,
        })
        .where(
          and(
            eq(own.id, input.rowId),
            eq(own.storeId, input.storeId),
            eq(own.webhookSecretHash, input.webhookSecretHash),
            staging ? isNull(own.providerBotId) : eq(own.providerBotId, input.providerBotId),
          ),
        );
    }
    await tx
      .delete(providerBotClaims)
      .where(
        and(
          eq(providerBotClaims.provider, "telegram"),
          eq(providerBotClaims.providerBotId, input.providerBotId),
          eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
        ),
      );
    return;
  }

  const restorePhase: ProviderBotClaimPhase =
    input.reservation.priorPhase === "completed" ? "completed" : "uncertain";
  await tx
    .update(providerBotClaims)
    .set({
      phase: restorePhase,
      lastErrorCode: input.errorCode,
      updatedAt: input.now,
    })
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
      ),
    );
}

/**
 * Transitions a `'reserved'` claim to `'mutating'` immediately prior to calling
 * `provider.setWebhook`, verifying the target row has not been rewritten or
 * disconnected since reservation.
 */
export async function admitClaimMutation(
  tx: Transaction,
  input: {
    role: ProviderBotClaimRole;
    rowId: string;
    storeId: string;
    providerBotId: string;
    webhookUrl: string;
    webhookSecretHash: string;
    generation: number;
    reservation: ClaimReservation;
    now: Date;
  },
): Promise<void> {
  const own = targetTable(input.role);
  const [row] = await tx
    .select({ id: own.id, status: own.status })
    .from(own)
    .where(
      and(
        eq(own.id, input.rowId),
        eq(own.storeId, input.storeId),
        eq(own.providerBotId, input.providerBotId),
        eq(own.webhookUrl, input.webhookUrl),
        eq(own.webhookSecretHash, input.webhookSecretHash),
        ...(input.role === "merchant"
          ? [eq(notificationBots.generation, input.generation)]
          : []),
      ),
    )
    .for("update")
    .limit(1);
  if (!row || row.status === "suspended" || row.status === "revoked") {
    throw new AppError("conflict", 409);
  }

  const [claim] = await tx
    .select()
    .from(providerBotClaims)
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
        eq(providerBotClaims.phase, "reserved"),
        eq(providerBotClaims.configFingerprint, input.reservation.configFingerprint),
      ),
    )
    .for("update")
    .limit(1);
  if (!claim) throw new AppError("conflict", 409);

  await tx
    .update(providerBotClaims)
    .set({
      phase: "mutating",
      leaseUntil: new Date(input.now.getTime() + CLAIM_IN_FLIGHT_LEASE_MS),
      updatedAt: input.now,
    })
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
      ),
    );
}

/**
 * Records the outcome when `provider.setWebhook` fails.
 *
 * Definite pre-effect Telegram rejections (`provider_rejected` / `provider_unavailable`
 * from HTTP 4xx/429 `{ ok: false }`) revert a clean claim back to `reserved` (or
 * `completed` for an active refresh) without setting `unresolvedExternalEffect`,
 * whereas `ambiguous` / unexpected failures mark `phase = 'uncertain'` and
 * `unresolvedExternalEffect = true` (sticky).
 */
export async function recordClaimMutationFailure(
  tx: Transaction,
  input: {
    providerBotId: string;
    reservation: ClaimReservation;
    definitePreEffectRejection: boolean;
    errorCode: string;
    now: Date;
  },
): Promise<void> {
  const [claim] = await tx
    .select()
    .from(providerBotClaims)
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
        eq(providerBotClaims.phase, "mutating"),
      ),
    )
    .for("update")
    .limit(1);
  if (!claim) return;

  if (input.definitePreEffectRejection && !claim.unresolvedExternalEffect) {
    const revertedPhase: ProviderBotClaimPhase =
      input.reservation.priorPhase === "completed" ? "completed" : "reserved";
    await tx
      .update(providerBotClaims)
      .set({
        phase: revertedPhase,
        lastErrorCode: input.errorCode,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(providerBotClaims.provider, "telegram"),
          eq(providerBotClaims.providerBotId, input.providerBotId),
          eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
        ),
      );
    return;
  }

  await tx
    .update(providerBotClaims)
    .set({
      phase: "uncertain",
      unresolvedExternalEffect: true,
      lastErrorCode: input.errorCode,
      updatedAt: input.now,
    })
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
      ),
    );
}

/**
 * Transitions a `'mutating'` claim to `'completed'` inside the completion
 * transaction, preserving `unresolvedExternalEffect` unchanged (sticky).
 * Returns `false` if the claim nonce, phase, or fingerprint was fenced.
 */
export async function completeClaimMutation(
  tx: Transaction,
  input: {
    providerBotId: string;
    reservation: ClaimReservation;
    now: Date;
  },
): Promise<boolean> {
  const [claim] = await tx
    .select()
    .from(providerBotClaims)
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
      ),
    )
    .for("update")
    .limit(1);
  if (
    !claim ||
    claim.claimNonce !== input.reservation.claimNonce ||
    claim.phase !== "mutating" ||
    claim.configFingerprint !== input.reservation.configFingerprint
  ) {
    return false;
  }

  await tx
    .update(providerBotClaims)
    .set({
      phase: "completed",
      lastErrorCode: null,
      updatedAt: input.now,
    })
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
      ),
    );
  return true;
}

/**
 * Marks a claim as `'uncertain'` with `unresolvedExternalEffect = true` when
 * `setWebhook` succeeded externally but the target row fence failed during
 * completion. Never touches a claim owned by a different nonce.
 */
export async function quarantineStaleClaimCompletion(
  tx: Transaction,
  input: {
    providerBotId: string;
    reservation: ClaimReservation;
    errorCode: string;
    now: Date;
  },
): Promise<void> {
  await tx
    .update(providerBotClaims)
    .set({
      phase: "uncertain",
      unresolvedExternalEffect: true,
      lastErrorCode: input.errorCode,
      updatedAt: input.now,
    })
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
      ),
    );
}

/**
 * Recovers a `'mutating'` claim if the post-`setWebhook` completion transaction
 * rolled back due to a database error (Scenario K), allowing immediate same-key
 * retry without stranding the reservation until lease expiry.
 */
export async function recoverClaimAfterCompletionDbFailure(
  tx: Transaction,
  input: {
    providerBotId: string;
    reservation: ClaimReservation;
    now: Date;
  },
): Promise<void> {
  const [claim] = await tx
    .select()
    .from(providerBotClaims)
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
        eq(providerBotClaims.phase, "mutating"),
      ),
    )
    .for("update")
    .limit(1);
  if (!claim) return;

  if (!claim.unresolvedExternalEffect) {
    const recoveredPhase: ProviderBotClaimPhase =
      input.reservation.priorPhase === "completed" ? "completed" : "reserved";
    await tx
      .update(providerBotClaims)
      .set({
        phase: recoveredPhase,
        lastErrorCode: "completion_db_error",
        updatedAt: input.now,
      })
      .where(
        and(
          eq(providerBotClaims.provider, "telegram"),
          eq(providerBotClaims.providerBotId, input.providerBotId),
          eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
        ),
      );
    return;
  }

  await tx
    .update(providerBotClaims)
    .set({
      phase: "uncertain",
      unresolvedExternalEffect: true,
      lastErrorCode: "completion_db_error",
      updatedAt: input.now,
    })
    .where(
      and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, input.providerBotId),
        eq(providerBotClaims.claimNonce, input.reservation.claimNonce),
      ),
    );
}
