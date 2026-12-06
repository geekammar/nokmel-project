const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Conversations open only for stores explicitly included in the pilot. */
export function conversationPilotStores(): string[] {
  if (process.env.CONVERSATIONS_ENABLED !== "true") return [];
  return [...new Set((process.env.CONVERSATIONS_PILOT_STORE_IDS ?? "")
    .split(",").map((id) => id.trim().toLowerCase()).filter((id) => uuid.test(id)))];
}

export function conversationsEnabled(storeId: string): boolean {
  return conversationPilotStores().includes(storeId.toLowerCase());
}
