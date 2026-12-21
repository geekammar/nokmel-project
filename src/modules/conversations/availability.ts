import { usesStagingConversationPolicy } from "@/shared/staging-conversations";
import { approvedStagingConversationStore } from "@/shared/staging-conversation-store";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A wildcard is reserved for an explicitly configured Vercel Preview. */
export function allPreviewStoresEnabled(): boolean {
  return !usesStagingConversationPolicy() &&
    process.env.CONVERSATIONS_ENABLED === "true" &&
    process.env.CONVERSATIONS_PILOT_STORE_IDS?.trim() === "*" &&
    process.env.VERCEL_ENV === "preview";
}

/** Explicit store allowlist used by the normal pilot. */
export function conversationPilotStores(): string[] {
  if (usesStagingConversationPolicy()) {
    const approvedStore = approvedStagingConversationStore();
    return approvedStore ? [approvedStore] : [];
  }
  if (process.env.CONVERSATIONS_ENABLED !== "true") return [];
  return [...new Set((process.env.CONVERSATIONS_PILOT_STORE_IDS ?? "")
    .split(",").map((id) => id.trim().toLowerCase()).filter((id) => uuid.test(id)))];
}

export function conversationsEnabled(storeId: string): boolean {
  return uuid.test(storeId.toLowerCase()) &&
    (allPreviewStoresEnabled() || conversationPilotStores().includes(storeId.toLowerCase()));
}
