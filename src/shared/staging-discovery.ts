import { isProtectedRenderStaging } from "./staging-conversations";

/** An exact deployment identity, never a general hosted-environment bypass.
 * Invitation eligibility is independent of the Telegram ingress kill switch.
 * This predicate alone is not authorization to use a provider or open checkout.
 */
export function isDiscoveryStagingService(): boolean {
  return process.env.NODE_ENV === "production" &&
    isProtectedRenderStaging() &&
    process.env.RENDER_SERVICE_ID === "srv-dcj6akuc6qcc73af6skg" &&
    process.env.APP_ORIGIN === "https://nokmel-rnd02c-staging.onrender.com";
}

/** Self-serve selling is only for the explicit Discovery ingress profile, never
 * the legacy controlled-test window or an unlabelled staging deployment. */
export function isDiscoveryOnboardingEnabled(): boolean {
  return isDiscoveryStagingService() && process.env.NOKMEL_STAGING_TELEGRAM_INGRESS_MODE === "discovery";
}
