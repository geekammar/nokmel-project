/** Mirrors the existing active-store rule for conversation writes. Not an authorization check. */
export function conversationAvailability(status: "active" | "draft" | "suspended") {
  const readOnlyReason = status === "active" ? null : status;
  return { readOnly: readOnlyReason !== null, readOnlyReason };
}
