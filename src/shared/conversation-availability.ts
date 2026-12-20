/** Mirrors the existing active-store rule for conversation writes. Not an authorization check. */
export type ConversationReadOnlyReason = "draft" | "suspended" | "viewer" | null;

export function conversationAvailability(status: "active" | "draft" | "suspended", canWrite: boolean) {
  const readOnlyReason: ConversationReadOnlyReason = !canWrite ? "viewer" : status === "active" ? null : status;
  return { readOnly: readOnlyReason !== null, readOnlyReason };
}
