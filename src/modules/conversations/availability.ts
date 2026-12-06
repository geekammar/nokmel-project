/**
 * Conversations stay closed unless an operator explicitly enables the feature.
 * The optional store allowlist is a pilot boundary, not an authorization
 * substitute: merchant/session/store checks still run on every request.
 */
export function conversationsEnabled(storeId: string): boolean {
  if (process.env.CONVERSATIONS_ENABLED !== "true") return false;
  const allowlist = (process.env.CONVERSATIONS_PILOT_STORE_IDS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  return allowlist.length === 0 || allowlist.includes(storeId);
}
