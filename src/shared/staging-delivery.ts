/**
 * Isolated prelaunch rollout only. The existing Staging access gate remains
 * responsible for protecting every dynamic route and disabling integrations.
 * This server-side setting cannot be supplied by a request or public bundle.
 */
export function isStagingOptionalDeliveryAreaEnabled(): boolean {
  return process.env.NOKMEL_DEPLOYMENT_ENV === "staging" &&
    process.env.NOKMEL_STAGING_ACCESS_ENABLED === "true" &&
    process.env.NOKMEL_STAGING_OPTIONAL_DELIVERY_AREA === "true";
}
