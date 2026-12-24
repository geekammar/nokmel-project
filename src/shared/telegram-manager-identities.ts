/** Public provider identities. This table grants no permission to enable transport. */
export const stageManagers = {
  storefront: { username: "nokmelxyz_bot", id: "9140192605" },
  merchant: { username: "nokmelnotif_bot", id: "9114498103" },
} as const;

export type ManagedBotPurpose = keyof typeof stageManagers;
export const managerPurposes = ["storefront", "merchant"] as const;

export function publicBotName(value?: string | null) {
  return value?.trim().replace(/^@/, "").toLowerCase();
}

export function isStageManager(id?: string | null, username?: string | null) {
  return managerPurposes.some((p) => stageManagers[p].id === id || stageManagers[p].username === publicBotName(username));
}
