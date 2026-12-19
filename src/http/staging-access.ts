import { timingSafeEqual } from "node:crypto";

export type StagingAccessDecision = {
  required: boolean;
  allowed: boolean;
  reason: "not_protected" | "development" | "disabled" | "authorized" | "unauthorized" | "integration_disabled" | "misconfigured";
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
 * It protects all dynamic application routes except the non-sensitive health
 * endpoint. It is not identity, authorization, or a network perimeter.
 */
export function evaluateStagingAccess(
  pathname: string,
  authorization: string | null | undefined,
  forwardedProto: string | null | undefined,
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
    if (enabled !== "false") {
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
  if (enabled !== "true" || !validStagingOrigin(process.env.APP_ORIGIN) || !validCredentials(username, password)) {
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
    return { required: true, allowed: false, reason: "integration_disabled" };
  }

  const presented = presentedCredential(authorization);
  if (!presented) return { required: true, allowed: false, reason: "unauthorized" };

  const expected = Buffer.from(`${username}:${password}`, "utf8");
  const matches = presented.length === expected.length && timingSafeEqual(presented, expected);
  return matches
    ? { required: true, allowed: true, reason: "authorized" }
    : { required: true, allowed: false, reason: "unauthorized" };
}
