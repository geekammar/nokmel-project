const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isProtectedRenderStaging(): boolean {
  return process.env.NOKMEL_DEPLOYMENT_ENV === "staging" &&
    process.env.NOKMEL_STAGING_ACCESS_ENABLED === "true";
}

function syntheticConversationIntent(): boolean {
  return process.env.NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS === "true" ||
    Boolean(process.env.NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID?.trim());
}

/** Block physical transport even when a synthetic setup is incomplete. This
 * does not authorize a live pilot or change unrelated non-synthetic setups. */
export function blocksTelegramDuringStagingSimulation(): boolean {
  return syntheticConversationIntent();
}

/** Never interpret a partially configured Staging fixture as a live pilot. */
export function usesStagingConversationPolicy(): boolean {
  return process.env.NOKMEL_DEPLOYMENT_ENV === "staging" ||
    process.env.NOKMEL_STAGING_ACCESS_ENABLED === "true" || syntheticConversationIntent();
}

export function syntheticStagingConversationStore(): string | null {
  if (!isProtectedRenderStaging() ||
      process.env.NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS !== "true" ||
      process.env.CONVERSATIONS_ENABLED !== "true") return null;

  const fixture = process.env.NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID?.trim().toLowerCase();
  const allowlist = process.env.CONVERSATIONS_PILOT_STORE_IDS?.trim().toLowerCase();
  // The whole string must be the single configured fixture. Do not discard
  // invalid/extraneous entries and mistake a partial match for authorization.
  return fixture && uuid.test(fixture) && allowlist === fixture ? fixture : null;
}

export function isSyntheticStagingConversation(storeId: string): boolean {
  return syntheticStagingConversationStore() === storeId.toLowerCase();
}
