import { acceptsStagingTelegramEdge, acceptsStagingTelegramDirectCandidate, requestsDirectStagingTelegram } from "@/shared/staging-managed";
import { timingSafeEqual } from "node:crypto";
import { isRouteHostRestricted } from "./route-policy";

export type StagingAccessDecision = {
  required: boolean;
  allowed: boolean;
  reason: "not_protected" | "development" | "disabled" | "authorized" | "app_auth" | "public_asset" | "unauthorized" | "integration_disabled" | "browser_route_disabled" | "telegram_edge" | "telegram_direct_candidate" | "misconfigured";
};

const DISABLED: StagingAccessDecision = {
  required: false,
  allowed: true,
  reason: "disabled",
};

function validStagingOrigin(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const origin = new URL(value);
    return origin.protocol === "https:"
      && !origin.username
      && !origin.password
      && origin.pathname === "/"
      && !origin.search
      && !origin.hash;
  } catch {
    return false;
  }
}

function validCredentials(username: string | undefined, password: string | undefined): username is string {
  return !!username
    && /^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$/.test(username)
    && !!password
    // Generate the secret from at least 32 random bytes (e.g. openssl rand
    // -base64 36). Restricting its alphabet keeps Basic parsing unambiguous.
    && /^[A-Za-z0-9+/=_-]{43,256}$/.test(password);
}

function isRenderDeployment(): boolean {
  return !!process.env.RENDER_SERVICE_ID || process.env.RENDER === "true";
}

/** This opt-in may only remove Staging's outer browser challenge. */
export function usesStagingBrowserAppAuth(): boolean {
  return process.env.NOKMEL_DEPLOYMENT_ENV === "staging" &&
    process.env.NOKMEL_STAGING_BROWSER_ACCESS === "app-auth";
}

function validBrowserAppAuthPin(appOrigin: string): boolean {
  const actualService = process.env.RENDER_SERVICE_ID;
  const pinnedService = process.env.NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID;
  return !!actualService && /^srv-[a-z0-9]+$/.test(actualService) &&
    actualService === pinnedService &&
    (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.onrender\.com$/.test(new URL(appOrigin).host) ||
      (actualService === "srv-dcj6akuc6qcc73af6skg" && appOrigin === "https://staging.nokmel.tech"));
}

function isBrowserAppSurface(pathname: string): boolean {
  // Standalone landing and existing app-authorized page/API families only.
  // Future public data/other routes do not inherit the exception.
  return pathname === "/" || pathname === "/ar" || pathname === "/en" ||
    isRouteHostRestricted(pathname);
}

/**
 * The four non-sensitive brand/PWA assets that the approved merchant
 * identity needs in browser app-auth mode: the manifest's 192/512 install
 * icons and the two surface brand marks used by the shared header.
 *
 * This is an exact-path, read-only allowance. It never widens into wildcard
 * extensions, directories, public media, or other methods, and it sits inside
 * the same Staging gate so environment pinning, HTTPS, canonical host and the
 * integration denials all still apply.
 */
export const STAGING_BROWSER_PUBLIC_ASSETS = new Set([
  "/merchant-install/nokmel-v1-192.png",
  "/merchant-install/nokmel-v1-512.png",
  "/nokmel-mark-light-surface.svg",
  "/nokmel-mark-dark-surface.svg",
]);

export function isStagingBrowserPublicAsset(pathname: string, method: string | undefined): boolean {
  return STAGING_BROWSER_PUBLIC_ASSETS.has(pathname) &&
    (method === "GET" || method === "HEAD");
}

function isExternalIntegrationRoute(pathname: string): boolean {
  return /^\/api\/(?:channels|internal\/notifications)(?:\/|$)/.test(pathname);
}

function requiresStagingAccess(pathname: string): boolean {
  // The only dynamic route intentionally public during prelaunch is the health
  // check. Next.js static assets are excluded by the Proxy matcher.
  return pathname !== "/api/healthz";
}

function presentedCredential(authorization: string | null | undefined): Buffer | null {
  if (!authorization || authorization.length > 1024) return null;
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(authorization);
  if (!match) return null;

  const encoded = match[1];
  const decoded = Buffer.from(encoded, "base64");
  if (!decoded.length || decoded.toString("base64") !== encoded) return null;
  return decoded;
}

/**
 * HTTP Basic is an explicitly approved, development-only shared access gate.
 * It protects dynamic application routes by default, except public health.
 * The pinned browser opt-in retains the Staging boundary and integration
 * denial while deferring the permitted routes to their application auth.
 */
export function evaluateStagingAccess(
  pathname: string,
  authorization: string | null | undefined,
  forwardedProto: string | null | undefined,
  integration?: { method: string; search: string; proof: string | null; telegramSecret?: string | null },
  method?: string,
): StagingAccessDecision {
  if (!requiresStagingAccess(pathname)) {
    return { required: false, allowed: true, reason: "not_protected" };
  }
  const renderDeployment = isRenderDeployment();
  if (renderDeployment && process.env.NODE_ENV !== "production") {
    return { required: true, allowed: false, reason: "misconfigured" };
  }
  if (process.env.NODE_ENV !== "production") {
    return { required: false, allowed: true, reason: "development" };
  }

  const deploymentEnvironment = process.env.NOKMEL_DEPLOYMENT_ENV;
  const enabled = process.env.NOKMEL_STAGING_ACCESS_ENABLED;

  // An unlabelled Render production runtime must not silently behave as
  // unprotected development Staging if its required marker was omitted.
  if (renderDeployment && deploymentEnvironment !== "staging" && deploymentEnvironment !== "production") {
    return { required: true, allowed: false, reason: "misconfigured" };
  }

  // Production may never activate the Staging Basic gate. A conflicting
  // setting blocks sensitive routes instead of silently changing behavior.
  if (deploymentEnvironment === "production") {
    if (enabled !== "false" || (requestsDirectStagingTelegram() && isExternalIntegrationRoute(pathname))) {
      return { required: true, allowed: false, reason: "misconfigured" };
    }
    return DISABLED;
  }

  // A Staging marker is an explicit contract: missing/typoed enablement,
  // origin, HTTPS scheme, or credential configuration fails closed.
  if (deploymentEnvironment !== "staging") {
    if (deploymentEnvironment !== undefined || (enabled !== undefined && enabled !== "false")) {
      return { required: true, allowed: false, reason: "misconfigured" };
    }
    return DISABLED;
  }

  const username = process.env.NOKMEL_STAGING_ACCESS_USERNAME;
  const password = process.env.NOKMEL_STAGING_ACCESS_PASSWORD;
  const origin = process.env.APP_ORIGIN;
  const browserAccess = process.env.NOKMEL_STAGING_BROWSER_ACCESS;
  const browserAppAuth = usesStagingBrowserAppAuth();
  if (enabled !== "true" || !origin || !validStagingOrigin(origin) ||
      (browserAccess !== undefined && !browserAppAuth) ||
      (browserAppAuth ? !validBrowserAppAuthPin(origin) : !validCredentials(username, password))) {
    return { required: true, allowed: false, reason: "misconfigured" };
  }

  // Render must terminate TLS before sending credentials to the application.
  // This forwarded-protocol check is an application assertion, not a trusted
  // edge or a substitute for the provider's HTTPS redirect.
  if (forwardedProto?.trim().toLowerCase() !== "https") {
    return { required: true, allowed: false, reason: "misconfigured" };
  }

  // External ingress and scheduler traffic remain off during prelaunch even
  // when a browser has valid shared Staging credentials.
  if (isExternalIntegrationRoute(pathname)) {
    if (acceptsStagingTelegramEdge(pathname, integration?.method, integration?.search, integration?.proof)) {
      return { required: true, allowed: true, reason: "telegram_edge" };
    }
    if (browserAppAuth && acceptsStagingTelegramDirectCandidate(pathname, integration?.method, integration?.search, integration?.telegramSecret)) {
      return { required: true, allowed: true, reason: "telegram_direct_candidate" };
    }
    return { required: true, allowed: false, reason: "integration_disabled" };
  }

  if (browserAppAuth) {
    if (isStagingBrowserPublicAsset(pathname, method)) {
      return { required: true, allowed: true, reason: "public_asset" };
    }
    return isBrowserAppSurface(pathname)
      ? { required: true, allowed: true, reason: "app_auth" }
      : { required: true, allowed: false, reason: "browser_route_disabled" };
  }

  const presented = presentedCredential(authorization);
  if (!presented) return { required: true, allowed: false, reason: "unauthorized" };

  const expected = Buffer.from(`${username}:${password}`, "utf8");
  const matches = presented.length === expected.length && timingSafeEqual(presented, expected);
  return matches
    ? { required: true, allowed: true, reason: "authorized" }
    : { required: true, allowed: false, reason: "unauthorized" };
}
