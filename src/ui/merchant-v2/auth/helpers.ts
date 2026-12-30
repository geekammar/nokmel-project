export const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function parseInviteFragment(hash: string): string {
  const fragment = hash.startsWith("#") ? hash.slice(1) : hash;
  return INVITE_TOKEN_PATTERN.test(fragment) ? fragment : "";
}

export type InviteLookupErrorKind =
  | "invalid_generic"
  | "rate_limited"
  | "csrf"
  | "network";

/**
 * Maps lookup errors to safe M04 display categories without disclosing whether
 * an account exists or whether a token was revoked vs already used.
 */
export function classifyInviteLookupError(code: string): InviteLookupErrorKind {
  if (code === "rate_limited") return "rate_limited";
  if (code === "csrf_rejected" || code === "origin_rejected") return "csrf";
  if (code === "network" || code === "internal") return "network";
  return "invalid_generic";
}

export type InviteAcceptErrorKind =
  | "conflict_link_only"
  | "uncertain"
  | "terminal_invalid"
  | "definite";

/**
 * Classifies POST /api/invitations/accept failures so uncertain outcomes never
 * auto-retry or falsely claim success/failure, and link-only conflicts route
 * explicitly to M05 without switching to legacy verification.
 */
export function classifyInviteAcceptError(
  code: string,
  linkOnly: boolean,
): InviteAcceptErrorKind {
  if (linkOnly && code === "conflict") return "conflict_link_only";
  if (code === "network" || code === "internal") return "uncertain";
  if (
    code === "invitation_invalid" ||
    code === "invitation_expired" ||
    code === "invitation_revoked" ||
    code === "invitation_used" ||
    code === "invitation_proof_unavailable"
  ) {
    return "terminal_invalid";
  }
  return "definite";
}

export function resolveStoreDisplayName(
  store: { name: string; nameAr: string; nameEn: string },
  locale: "ar" | "en",
): string {
  return (locale === "ar" ? store.nameAr : store.nameEn) || store.name;
}
