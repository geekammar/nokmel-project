export type DirectCreationPurpose = "storefront" | "merchant";

/**
 * TG-01 spike boundary. The flag is closed unless an operator opts in for a
 * reviewed Staging exercise. This module only builds the documented Telegram
 * creation link; it never creates an attempt, a bot or a binding.
 */
export const DIRECT_CREATION_FLAG = "TELEGRAM_DIRECT_CREATION_ENABLED";

export const DIRECT_CREATION_NAME_MAX_LENGTH = 48;

export function directCreationEnabled(): boolean {
  return process.env[DIRECT_CREATION_FLAG] === "true";
}

export function normalizeDirectCreationUsername(value: string): string {
  const trimmed = value.trim().toLowerCase();
  return trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
}

/**
 * Bot usernames are 5-32 characters, start with a Latin letter, use only
 * a-z/0-9/_ and end in "bot". Telegram remains the authority on availability;
 * this only catches an invalid shape before opening the creation window.
 */
export function isValidDirectCreationUsername(value: string): boolean {
  const username = normalizeDirectCreationUsername(value);
  return username.length >= 5 && username.length <= 32 &&
    /^[a-z][a-z0-9_]{1,28}bot$/.test(username);
}

export function directCreationDisplayName(value: string): string {
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(cleaned || "Nokmel store")
    .slice(0, DIRECT_CREATION_NAME_MAX_LENGTH)
    .join("");
}

/**
 * Deterministic synthetic suggestion for the spike. It is not persisted and it
 * does not reserve the username. The `nkd` prefix marks the direct experiment
 * so it is distinguishable from the manager-bot `nks`/`nkm` attempts.
 */
export function suggestedDirectUsername(storeId: string, purpose: DirectCreationPurpose): string {
  const compact = storeId.replace(/[^0-9a-f]/gi, "").toLowerCase().slice(0, 8) || "store";
  return `nkd_${compact}${purpose === "storefront" ? "s" : "m"}_bot`;
}

export function buildDirectCreationLink(input: {
  managerUsername: string;
  username: string;
  name: string;
}): string | null {
  const manager = input.managerUsername.trim();
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(manager)) return null;
  const username = normalizeDirectCreationUsername(input.username);
  if (!isValidDirectCreationUsername(username)) return null;
  const link = new URL(`https://t.me/newbot/${encodeURIComponent(manager)}/${encodeURIComponent(username)}`);
  link.searchParams.set("name", directCreationDisplayName(input.name));
  return link.toString();
}
