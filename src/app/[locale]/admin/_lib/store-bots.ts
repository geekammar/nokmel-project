import "server-only";
import { inArray } from "drizzle-orm";
import type { Database } from "@/db/types";
import { channelConnections, notificationBots } from "@/db/schema";
import { requirePlatformAdmin, type Principal } from "@/modules/identity";

export type AdminBotSummary = {
  storefront: {
    status: "active" | "linking" | "suspended" | "none";
    username: string | null;
  };
  notifications: {
    status: "active" | "linking" | "revoked" | "none";
    username: string | null;
  };
};

const emptySummary = (): AdminBotSummary => ({
  storefront: { status: "none", username: null },
  notifications: { status: "none", username: null },
});

/**
 * Admin read model for channel state. It intentionally selects only the
 * public bot identity and lifecycle state; tokens and webhook secrets stay in
 * the channel module and never reach the admin page.
 */
export async function getAdminBotSummaries(
  db: Database,
  actor: Principal | null,
  storeIds: string[],
): Promise<Map<string, AdminBotSummary>> {
  requirePlatformAdmin(actor);
  const summaries = new Map(storeIds.map((storeId) => [storeId, emptySummary()]));
  if (storeIds.length === 0) return summaries;

  const [storefrontRows, notificationRows] = await Promise.all([
    db
      .select({
        storeId: channelConnections.storeId,
        status: channelConnections.status,
        username: channelConnections.botUsername,
      })
      .from(channelConnections)
      .where(inArray(channelConnections.storeId, storeIds)),
    db
      .select({
        storeId: notificationBots.storeId,
        status: notificationBots.status,
        username: notificationBots.botUsername,
      })
      .from(notificationBots)
      .where(inArray(notificationBots.storeId, storeIds)),
  ]);

  for (const row of storefrontRows) {
    const summary = summaries.get(row.storeId);
    if (summary) {
      summary.storefront = { status: row.status, username: row.username };
    }
  }
  for (const row of notificationRows) {
    const summary = summaries.get(row.storeId);
    if (summary) {
      summary.notifications = { status: row.status, username: row.username };
    }
  }
  return summaries;
}

export async function getAdminBotSummary(
  db: Database,
  actor: Principal | null,
  storeId: string,
): Promise<AdminBotSummary> {
  const summaries = await getAdminBotSummaries(db, actor, [storeId]);
  return summaries.get(storeId) ?? emptySummary();
}
