export type RoutePolicyInput = {
  pathname: string;
  requestOrigin: string;
  hostHeader?: string | null;
  forwardedHost?: string | null;
  forwardedProto?: string | null;
};

export type RoutePolicyDecision = {
  protected: boolean;
  allowed: boolean;
  reason: "unprotected" | "disabled" | "missing_canonical_origin" | "host_mismatch" | "canonical_host";
};

const LOCALIZED_RESTRICTED_ROUTE = /^\/(?:ar|en)\/(?:admin|app|invite|login)(?:\/|$)/;
const RESTRICTED_API_ROUTE = /^\/api\/(?:admin|auth|channels|invitations|internal\/notifications|stores)(?:\/|$)/;

/**
 * Routes that previously depended on the QA-only Vercel firewall. Public
 * marketing/storefront pages and the health endpoint intentionally stay out
 * of this list so normal buyer and Render health-check traffic is unaffected.
 */
export function isRouteHostRestricted(pathname: string): boolean {
  return LOCALIZED_RESTRICTED_ROUTE.test(pathname) || RESTRICTED_API_ROUTE.test(pathname);
}

function canonicalOrigin(): URL | null {
  const configured = process.env.APP_ORIGIN;
  if (!configured) return null;
  try {
    const parsed = new URL(configured);
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return null;
    return parsed;
  } catch {
    return null;
  }
}

function exactHeaderValue(value: string | null | undefined): string | null {
  if (!value || value.includes(",")) return null;
  return value.trim().toLowerCase() || null;
}

/**
 * Evaluate the host boundary in one place so the Next.js Proxy and focused
 * security tests share the same fail-closed rules. Host headers are used only
 * for denial checks; they are never accepted as an authorization credential.
 */
export function evaluateRoutePolicy(input: RoutePolicyInput): RoutePolicyDecision {
  if (!isRouteHostRestricted(input.pathname)) {
    return { protected: false, allowed: true, reason: "unprotected" };
  }

  // Development and unit tests retain the existing local workflow. Production
  // always enforces this policy, including when APP_ORIGIN is accidentally
  // missing, which prevents an open fallback.
  const enabled = process.env.NODE_ENV === "production"
    || process.env.NOKMEL_ROUTE_PROTECTION === "canonical-host";
  if (!enabled) return { protected: true, allowed: true, reason: "disabled" };

  const expected = canonicalOrigin();
  if (!expected) {
    return { protected: true, allowed: false, reason: "missing_canonical_origin" };
  }

  let requested: URL;
  try {
    requested = new URL(input.requestOrigin);
  } catch {
    return { protected: true, allowed: false, reason: "host_mismatch" };
  }

  if (requested.origin !== expected.origin) {
    return { protected: true, allowed: false, reason: "host_mismatch" };
  }

  const host = exactHeaderValue(input.hostHeader);
  if (host !== expected.host.toLowerCase()) {
    return { protected: true, allowed: false, reason: "host_mismatch" };
  }

  const forwardedHost = input.forwardedHost == null
    ? null
    : exactHeaderValue(input.forwardedHost);
  if (input.forwardedHost != null && forwardedHost !== expected.host.toLowerCase()) {
    return { protected: true, allowed: false, reason: "host_mismatch" };
  }

  const forwardedProto = input.forwardedProto == null
    ? null
    : exactHeaderValue(input.forwardedProto);
  if (input.forwardedProto != null && forwardedProto !== expected.protocol.slice(0, -1)) {
    return { protected: true, allowed: false, reason: "host_mismatch" };
  }

  return { protected: true, allowed: true, reason: "canonical_host" };
}
