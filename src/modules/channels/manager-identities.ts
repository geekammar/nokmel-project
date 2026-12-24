import { isStageManager, managerPurposes, publicBotName, type ManagedBotPurpose } from "@/shared/telegram-manager-identities";
export { isStageManager, managerPurposes, stageManagers, type ManagedBotPurpose } from "@/shared/telegram-manager-identities";

export const managerFamilies = ["NOKMEL_STAGING", "NOKMEL_PRODUCTION", "NOKMEL_TEST", "TELEGRAM"] as const;
export type ManagerFamily = typeof managerFamilies[number];

export function managerPrefix(family: ManagerFamily, purpose: ManagedBotPurpose) {
  return `${family}_${purpose.toUpperCase()}_MANAGER`;
}

/** Deny even when transport is off or a manager configuration is incomplete. */
export function isManagerIdentity(id?: string | null, username?: string | null) {
  if (isStageManager(id, username)) return true;
  for (const family of managerFamilies) {
    for (const purpose of managerPurposes) {
      const prefix = managerPrefix(family, purpose);
      if ((id && (id === process.env[`${prefix}_ID`]?.trim() || id === process.env[`${prefix}_TOKEN`]?.trim().split(":")[0])) ||
          (username && publicBotName(username) === publicBotName(process.env[`${prefix}_USERNAME`]))) return true;
    }
  }
  return false;
}

/** Active or historical persisted rows are classified by both provider identifiers. */
export function isManagerChildRow(row: { providerBotId: string | null; botUsername: string | null }) {
  return isManagerIdentity(row.providerBotId, row.botUsername);
}
