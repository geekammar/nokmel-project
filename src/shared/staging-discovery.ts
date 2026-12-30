import { isProtectedRenderStaging } from "./staging-conversations";

/** An exact deployment identity, never a general hosted-environment bypass.
 * Invitation eligibility is independent of the Telegram ingress kill switch.
 * This predicate alone is not authorization to use a provider or open checkout.
 */
export function isDiscoveryStagingService(): boolean {
  return process.env.NODE_ENV === "production" &&
    isProtectedRenderStaging() &&
    process.env.RENDER_SERVICE_ID === "srv-dcj6akuc6qcc73af6skg" &&
    (process.env.APP_ORIGIN === "https://nokmel-rnd02c-staging.onrender.com" ||
      process.env.APP_ORIGIN === "https://staging.nokmel.tech");
}

/** Separate Production identity. Never treat a Stage marker or the Stage
 * service as a Production deployment. This is not ingress authentication. */
export function isDiscoveryProductionService(): boolean {
  const e = process.env;
  const service = e.RENDER_SERVICE_ID;
  if (e.NODE_ENV !== "production" || e.NOKMEL_DEPLOYMENT_ENV !== "production" ||
      e.NOKMEL_STAGING_ACCESS_ENABLED !== "false" ||
      Object.keys(e).some(key => key.startsWith("NOKMEL_STAGING_") &&
        key !== "NOKMEL_STAGING_ACCESS_ENABLED" && e[key] !== undefined) ||
      !service || !/^srv-[a-z0-9]+$/.test(service) ||
      service === "srv-dcj6akuc6qcc73af6skg" ||
      service !== e.NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID ||
      !e.APP_ORIGIN || e.APP_ORIGIN === "https://nokmel-rnd02c-staging.onrender.com" ||
      e.APP_ORIGIN === "https://staging.nokmel.tech" ||
      e.APP_ORIGIN !== e.NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN) return false;
  try {
    const origin = new URL(e.APP_ORIGIN);
    return origin.protocol === "https:" && origin.origin === e.APP_ORIGIN;
  } catch { return false; }
}

export function isDiscoveryProductionEnabled(): boolean {
  return isDiscoveryProductionService() && process.env.NOKMEL_PRODUCTION_DISCOVERY_ENABLED === "true";
}

/** Founder stop controls and issued-invitation interpretation remain available
 * when the Production onboarding kill switch is turned off. */
export function isDiscoveryService(): boolean {
  return isDiscoveryStagingService() || isDiscoveryProductionService();
}

/** Self-serve selling is only for the explicit Discovery ingress profile, never
 * the legacy controlled-test window or an unlabelled staging deployment. */
export function isDiscoveryOnboardingEnabled(): boolean {
  return isDiscoveryProductionEnabled() || (isDiscoveryStagingService() && process.env.NOKMEL_STAGING_TELEGRAM_INGRESS_MODE === "discovery");
}
