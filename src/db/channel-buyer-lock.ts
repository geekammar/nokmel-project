import { sql, type SQL } from "drizzle-orm";
import type { ChannelBuyer } from "./schema";
import type { Transaction } from "./types";

type LockedBuyer = Pick<ChannelBuyer, "id" | "connectionId" | "providerBotId" | "providerUserId" | "displayName" | "locale">;

/** Private DB witness, not a channel authorization decision. */
export function lockedBuyerRow(storeId: string, buyerId: string | SQL) {
  return sql`nokmel_private.lock_channel_buyer(${storeId}::uuid, ${buyerId}::uuid)`;
}

export async function lockChannelBuyer(tx: Transaction, storeId: string, buyerId: string) {
  const [buyer] = await tx.execute<LockedBuyer>(sql`
    SELECT id, connection_id AS "connectionId", provider_bot_id AS "providerBotId",
           provider_user_id AS "providerUserId", display_name AS "displayName", locale
    FROM ${lockedBuyerRow(storeId, buyerId)}
  `);
  return buyer ?? null;
}
