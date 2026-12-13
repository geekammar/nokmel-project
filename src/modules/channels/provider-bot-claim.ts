import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { channelConnections, notificationBots } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { AppError } from "../identity";

export type ProviderBotClaimRole = "storefront" | "merchant";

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
 * C2 provider identity claim.
 *
 * Reserves a verified numeric Telegram provider bot ID on the current linking
 * row *before* any external webhook configuration. Competing claims for the
 * same provider identity serialize on a transaction-scoped advisory lock keyed
 * by the provider bot ID, so a storefront start-link and a merchant
 * notification setup can never both reserve the same bot, and neither can a
 * second store in the same role.
 *
 * The reservation leaves `providerVerifiedAt` unverified: the caller completes
 * the claim only after the remaining provider checks (getMe identity, webhook
 * ownership, setWebhook) succeed, fenced by the webhook secret and generation.
 *
 * Retrying the same authorized claim is idempotent: a row that already carries
 * the same provider bot ID and webhook secret is accepted. A rewritten row
 * (different webhook secret), a foreign reservation or a manager identity is
 * rejected fail-closed. The advisory lock is never held across network calls;
 * callers invoke this inside their own short database transaction.
 */
export async function reserveProviderBotClaim(
  tx: Transaction,
  input: {
    role: ProviderBotClaimRole;
    /** Connection or notification bot row id. */
    rowId: string;
    storeId: string;
    providerBotId: string;
    botUsername: string;
    /** Fence: must match the row prepared by the current linking attempt. */
    webhookSecretHash: string;
    now: Date;
  },
): Promise<void> {
  const taken =
    input.role === "storefront" ? "channel_bot_taken" : "notification_bot_taken";

  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`provider-bot-claim:${input.providerBotId}`}, 0))`,
  );

  // Neither manager identity may ever be claimed as a child bot.
  if (configuredManagerBotIds().has(input.providerBotId)) {
    throw new AppError(taken, 409);
  }

  const own = input.role === "storefront" ? channelConnections : notificationBots;
  const other = input.role === "storefront" ? notificationBots : channelConnections;

  // Same role: another store or another row already holds the identity.
  const [sameRole] = await tx
    .select({ id: own.id })
    .from(own)
    .where(and(
      eq(own.provider, "telegram"),
      eq(own.providerBotId, input.providerBotId),
      ne(own.id, input.rowId),
    ))
    .limit(1);
  if (sameRole) throw new AppError(taken, 409);

  // Other role: storefront and merchant bots share the same claim rule.
  const [otherRole] = await tx
    .select({ id: other.id })
    .from(other)
    .where(and(
      eq(other.provider, "telegram"),
      eq(other.providerBotId, input.providerBotId),
    ))
    .limit(1);
  if (otherRole) throw new AppError(taken, 409);

  // Reserve the identity on the current linking row. The webhook secret fence
  // keeps a superseded attempt from claiming through a rewritten row.
  const [reserved] = await tx
    .update(own)
    .set({
      providerBotId: input.providerBotId,
      botUsername: input.botUsername,
      updatedAt: input.now,
    })
    .where(and(
      eq(own.id, input.rowId),
      eq(own.storeId, input.storeId),
      eq(own.webhookSecretHash, input.webhookSecretHash),
      or(isNull(own.providerBotId), eq(own.providerBotId, input.providerBotId)),
    ))
    .returning({ id: own.id });
  if (!reserved) throw new AppError("conflict", 409);
}
