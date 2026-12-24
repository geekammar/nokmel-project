/** Public provider identities. This table grants no permission to enable transport. */
export const stageManagers = {
  storefront: { username: "nokmelxyz_bot", id: "9140192605" },
  merchant: { username: "nokmelnotif_bot", id: "9114498103" },
} as const;

export type ManagedBotPurpose = keyof typeof stageManagers;
export const managerPurposes = ["storefront", "merchant"] as const;
export const managerFamilies = ["NOKMEL_STAGING", "NOKMEL_PRODUCTION", "NOKMEL_TEST", "TELEGRAM"] as const;
export type ManagerFamily = typeof managerFamilies[number];

export function managerPrefix(family: ManagerFamily, purpose: ManagedBotPurpose) {
  return `${family}_${purpose.toUpperCase()}_MANAGER`;
}

export function isStageManager(id?: string | null, username?: string | null) {
  return managerPurposes.some((p) => stageManagers[p].id === id || stageManagers[p].username === username?.trim().toLowerCase());
}

/** Deny even when transport is off or a manager configuration is incomplete. */
export function isManagerIdentity(id?: string | null, username?: string | null) {
  if (isStageManager(id, username)) return true;
  for (const family of managerFamilies) {
    for (const purpose of managerPurposes) {
      const prefix = managerPrefix(family, purpose);
      if ((id && (id === process.env[`${prefix}_ID`]?.trim() || id === process.env[`${prefix}_TOKEN`]?.trim().split(":")[0])) ||
          (username && username.trim().toLowerCase() === process.env[`${prefix}_USERNAME`]?.trim().toLowerCase())) return true;
    }
  }
  return false;
}

/** Active or historical persisted rows are classified by both provider identifiers. */
export function isManagerChildRow(row: { providerBotId: string | null; botUsername: string | null }) {
  return isManagerIdentity(row.providerBotId, row.botUsername);
}
