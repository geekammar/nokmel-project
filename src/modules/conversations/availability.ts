import { isDiscoveryProductionEnabled } from "@/shared/staging-discovery";
import { stagingManagedEnrollment } from "@/shared/staging-managed";
import { syntheticStagingConversationStore, usesStagingConversationPolicy, blocksTelegramDuringStagingSimulation } from "@/shared/staging-conversations";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A wildcard is reserved for an explicitly configured Vercel Preview. */
export function allPreviewStoresEnabled(): boolean {
  return !usesStagingConversationPolicy() &&
    process.env.CONVERSATIONS_ENABLED === "true" &&
    process.env.CONVERSATIONS_PILOT_STORE_IDS?.trim() === "*" &&
    process.env.VERCEL_ENV === "preview";
}

/** The already-authorized Discovery deployment serves invited merchants without
 * another per-store allowlist. Database access and managed bot proof remain
 * mandatory at the call sites; synthetic and partial Stage setups fail closed. */
export function allDiscoveryStoresEnabled(): boolean {
  return process.env.TELEGRAM_MANAGED_BOTS_ENABLED === "true" &&
    (stagingManagedEnrollment()?.mode === "discovery" ||
      (isDiscoveryProductionEnabled() && process.env.CONVERSATIONS_ENABLED === "true"));
}

/** Legacy/synthetic Stage must never send real conversation messages. */
export function blocksConversationTransport(): boolean {
  return blocksTelegramDuringStagingSimulation() ||
    (usesStagingConversationPolicy() && !allDiscoveryStoresEnabled());
}

/** Explicit store allowlist used by the normal pilot. */
export function conversationPilotStores(): string[] {
  if (usesStagingConversationPolicy()) {
    const fixture = syntheticStagingConversationStore();
    return fixture ? [fixture] : [];
  }
  if (process.env.CONVERSATIONS_ENABLED !== "true") return [];
  return [...new Set((process.env.CONVERSATIONS_PILOT_STORE_IDS ?? "")
    .split(",").map((id) => id.trim().toLowerCase()).filter((id) => uuid.test(id)))];
}

export function conversationsEnabled(storeId: string): boolean {
  return uuid.test(storeId.toLowerCase()) &&
    (allDiscoveryStoresEnabled() || allPreviewStoresEnabled() || conversationPilotStores().includes(storeId.toLowerCase()));
}
