import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { channelConnections, stores } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { hasPublishedBuyerCatalogItem } from "@/modules/catalog";
import { isManagerIdentity, stageManagers } from "@/modules/channels/manager-identities";
import { AppError } from "@/modules/identity";

// Match the merchant Home setup checklist without selecting contact values.
export const storefrontIdentityConfigured = sql<boolean>`(${stores.nameAr} <> '' and ${stores.nameEn} <> ''
  and ${stores.greetingAr} <> '' and ${stores.greetingEn} <> '' and ${stores.supportPhone} <> '')`;

export async function readStorefrontConnection(tx: Transaction, storeId: string, lock = false) {
  const query = tx.select({
    id: channelConnections.id,
    status: channelConnections.status,
    providerBotId: channelConnections.providerBotId,
    providerVerifiedAt: channelConnections.providerVerifiedAt,
    activatedAt: channelConnections.activatedAt,
    // Same username predicate as the buyer-link builder; select only its boolean.
    hasBuyerUsername: sql<boolean>`coalesce(${channelConnections.botUsername} ~ '^[A-Za-z][A-Za-z0-9_]{4,31}
  }).from(channelConnections).where(and(
    eq(channelConnections.storeId, storeId), eq(channelConnections.provider, "telegram"),
  )).limit(1);
  const [connection] = await (lock ? query.for("share") : query);
  return connection;
}

export function hasVerifiedBuyerLink(
  connection: Awaited<ReturnType<typeof readStorefrontConnection>> | undefined,
  now: Date,
): boolean {
  return connection?.status === "active" && !isManagerIdentity(connection.providerBotId) && connection.providerVerifiedAt !== null &&
    connection.providerVerifiedAt <= now && connection.hasBuyerUsername;
}

/** The activation caller holds the store row lock before locking readiness witnesses. */
export async function assertStorefrontReady(tx: Transaction, storeId: string, identityConfigured: boolean, now: Date) {
  if (!identityConfigured ||
      !hasVerifiedBuyerLink(await readStorefrontConnection(tx, storeId, true), now) ||
      !await hasPublishedBuyerCatalogItem(tx, storeId, { lock: true })) {
    throw new AppError("store_not_ready", 409);
  }
}

      and lower(${channelConnections.botUsername}) not in (${stageManagers.storefront.username}, ${stageManagers.merchant.username}), false)`,
  }).from(channelConnections).where(and(
    eq(channelConnections.storeId, storeId), eq(channelConnections.provider, "telegram"),
  )).limit(1);
  const [connection] = await (lock ? query.for("share") : query);
  return connection;
}

export function hasVerifiedBuyerLink(
  connection: Awaited<ReturnType<typeof readStorefrontConnection>> | undefined,
  now: Date,
): boolean {
  return connection?.status === "active" && connection.providerVerifiedAt !== null &&
    connection.providerVerifiedAt <= now && connection.hasBuyerUsername;
}

/** The activation caller holds the store row lock before locking readiness witnesses. */
export async function assertStorefrontReady(tx: Transaction, storeId: string, identityConfigured: boolean, now: Date) {
  if (!identityConfigured ||
      !hasVerifiedBuyerLink(await readStorefrontConnection(tx, storeId, true), now) ||
      !await hasPublishedBuyerCatalogItem(tx, storeId, { lock: true })) {
    throw new AppError("store_not_ready", 409);
  }
}
