// Runtime allowlists: an older deployment must not grant access for a role it
// does not understand. Keep read support separate from explicit write grants.
export const supportedMerchantRoles = ["owner", "member"] as const;
export type SupportedMerchantRole = (typeof supportedMerchantRoles)[number];

export function isSupportedMerchantRole(role: unknown): role is SupportedMerchantRole {
  return supportedMerchantRoles.some((candidate) => candidate === role);
}

export function isMerchantWriter(role: unknown): boolean {
  return role === "owner" || role === "member";
}
