import { timingSafeEqual } from "node:crypto";
import { isDiscoveryStagingService } from "./staging-discovery";
import { blocksTelegramDuringStagingSimulation, isProtectedRenderStaging } from "./staging-conversations";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const telegramId = /^[1-9][0-9]{0,15}$/;

export function hasStageManagedPolicy(): boolean {
  // Local fixture tests intentionally simulate selected Stage domain policies
  // using an injected, non-network provider. A real deployed Stage runtime
  // always enforces the managed policy, including a misconfigured Render marker.
  const deploymentRuntime = process.env.NODE_ENV === "production" ||
    !!process.env.RENDER_SERVICE_ID || process.env.RENDER === "true";
  return deploymentRuntime && (process.env.NOKMEL_DEPLOYMENT_ENV === "staging" || isProtectedRenderStaging());
}

/** A configured direct exception must never silently fall back to relay. */
export function requestsDirectStagingTelegram(): boolean {
  return process.env.NOKMEL_STAGING_TELEGRAM_INGRESS_MODE === "discovery" ||
    process.env.NOKMEL_STAGING_TELEGRAM_INGRESS_MODE === "direct-test" ||
    process.env.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED !== undefined ||
    process.env.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT !== undefined ||
    process.env.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT !== undefined;
}

// A deployment must start after the operator's approval. A future-dated
// approval cannot silently become valid later in the same running process.
const directProcessStartedAt = performance.timeOrigin;
const directMaxWindowMs = 4 * 60 * 60 * 1000;

export function strictDirectTimestamp(value: string | undefined): number | null {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value ? timestamp : null;
}

export function validDirectApprovalWindow(env: NodeJS.ProcessEnv = process.env, now = Date.now()): boolean {
  const approvedAt = strictDirectTimestamp(env.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT);
  const expires = strictDirectTimestamp(env.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT);
  return approvedAt !== null && expires !== null &&
    approvedAt <= directProcessStartedAt && approvedAt <= now &&
    expires > now && expires > approvedAt && expires - approvedAt <= directMaxWindowMs;
}

export function stagingTelegramIngressMode(): "relay" | "direct-test" | "discovery" | null {
  const e = process.env;
  const mode = e.NOKMEL_STAGING_TELEGRAM_INGRESS_MODE ?? "relay";
  if (mode === "relay" && !requestsDirectStagingTelegram()) return mode;
  if (mode === "discovery") {
    // Discovery is an explicit Stage-only replacement, never a way to extend
    // the old window or reuse a controlled checkout permit.
    const legacyScope = [
      "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED",
      "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT",
      "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT",
      "NOKMEL_STAGING_MANAGED_STORE_ID", "NOKMEL_STAGING_MANAGED_OWNER_ID",
      "NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID", "NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID",
      "NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID", "NOKMEL_STAGING_TELEGRAM_EDGE_SECRET",
    ];
    return isDiscoveryStagingService() &&
      e.NOKMEL_STAGING_BROWSER_ACCESS === "app-auth" &&
      e.RENDER_SERVICE_ID === e.NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID &&
      legacyScope.every(key => e[key] === undefined) ? mode : null;
  }
  if (mode !== "direct-test" || e.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED !== "true" ||
      e.NODE_ENV !== "production" || !isProtectedRenderStaging() ||
      e.NOKMEL_STAGING_BROWSER_ACCESS !== "app-auth" ||
      !e.RENDER_SERVICE_ID || e.RENDER_SERVICE_ID !== e.NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID ||
      !validDirectApprovalWindow(e) ||
      !uuid.test(e.NOKMEL_STAGING_MANAGED_STORE_ID ?? "") ||
      !uuid.test(e.NOKMEL_STAGING_MANAGED_OWNER_ID ?? "")) return null;
  return mode;
}

/** Isolated Staging transport pins; store authorization is persistent and DB-scoped. */
export function stagingManagedEnrollment() {
  const e = process.env;
  const storeId = e.NOKMEL_STAGING_MANAGED_STORE_ID;
  const ownerId = e.NOKMEL_STAGING_MANAGED_OWNER_ID;
  const ownerTelegramId = e.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID;
  const buyerTelegramId = e.NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID;
  const origin = e.NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN;
  const edgeSecret = e.NOKMEL_STAGING_TELEGRAM_EDGE_SECRET;
  const mode = stagingTelegramIngressMode();
  if (!mode || e.NODE_ENV !== "production" || !isProtectedRenderStaging() ||
      e.NOKMEL_STAGING_MANAGED_BOTS_ENABLED !== "true" || blocksTelegramDuringStagingSimulation() ||
      !e.RENDER_SERVICE_ID || !/^srv-[a-z0-9]+$/.test(e.RENDER_SERVICE_ID) ||
      e.RENDER_SERVICE_ID !== e.NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID ||
      // Discovery already checks the exact service and canonical origin in stagingTelegramIngressMode.
      (!/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(e.APP_ORIGIN ?? "") &&
        (mode !== "discovery" || e.TELEGRAM_MANAGED_BOTS_ENABLED !== "true")) ||
      !origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
      (mode === "relay" ? (origin === e.APP_ORIGIN || !edgeSecret || !/^[A-Za-z0-9_-]{43,86}$/.test(edgeSecret)) : origin !== e.APP_ORIGIN) ||
      (mode !== "discovery" && (!ownerTelegramId || !telegramId.test(ownerTelegramId) ||
        !buyerTelegramId || !telegramId.test(buyerTelegramId) || buyerTelegramId === ownerTelegramId)) ||
      e.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true" ||
      e.TELEGRAM_STOREFRONT_MANAGER_TOKEN || e.TELEGRAM_MERCHANT_MANAGER_TOKEN ||
      (storeId && !uuid.test(storeId)) || (ownerId && !uuid.test(ownerId)) || Boolean(storeId) !== Boolean(ownerId)) return null;
  if (mode === "discovery") return { storeId: undefined, ownerId: undefined, ownerTelegramId: undefined,
    buyerTelegramId: undefined, origin, edgeSecret: undefined, mode } as const;
  // storeId/ownerId remain optional legacy pins for the isolated order-alert
  // fixture only. Enrollment and provisioning are database-scoped.
  return {storeId, ownerId, ownerTelegramId: ownerTelegramId!, buyerTelegramId: buyerTelegramId!, origin, edgeSecret, mode};
}

export function allowsStagingManagedOwner(storeId: string, ownerId: string): boolean {
  // This synchronous helper is only an early route/UI filter. Persistent
  // store/owner eligibility is always checked with the database by
  // activeEnrolledManagedOwner before managed work. Do not treat an environment
  // pin as enrollment (or require every eligible store to be added to Render).
  if (requestsDirectStagingTelegram()) {
    const scope = stagingManagedEnrollment();
    if (scope?.mode === "discovery") return uuid.test(storeId) && uuid.test(ownerId);
    return scope?.mode === "direct-test" && scope.storeId === storeId && scope.ownerId === ownerId;
  }
  void storeId;
  void ownerId;
  return true;
}

const managerPath = /^\/api\/channels\/managed\/telegram\/(?:storefront|merchant)\/webhook$/;
const childPath = /^\/api\/channels\/(?:notification\/)?telegram\/([0-9a-f-]+)\/webhook$/;

export function acceptsStagingTelegramEdge(path: string, method?: string, search?: string, proof?: string | null): boolean {
  const scope = stagingManagedEnrollment();
  const child = childPath.exec(path);
  if (!scope || scope.mode !== "relay" || !scope.edgeSecret || method !== "POST" || search !== "" ||
      (!managerPath.test(path) && !(child && uuid.test(child[1]))) ||
      !proof || proof.length !== scope.edgeSecret.length) return false;
  const actual = Buffer.from(proof);
  const expected = Buffer.from(scope.edgeSecret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Admission only: child secrets are verified against the existing DB binding
 * by the route handler before any update processing. No source-IP assertion. */
export function acceptsStagingTelegramDirectCandidate(path: string, method?: string, search?: string, secret?: string | null): boolean {
  const scope = stagingManagedEnrollment();
  if ((scope?.mode !== "direct-test" && scope?.mode !== "discovery") || process.env.TELEGRAM_MANAGED_BOTS_ENABLED !== "true" ||
      method !== "POST" || search !== "" || !secret || !/^[A-Za-z0-9_-]{43,86}$/.test(secret)) return false;
  const child = childPath.exec(path);
  if (child && uuid.test(child[1])) return true;
  if (!managerPath.test(path)) return false;
  const purpose = path.includes("/storefront/") ? "STOREFRONT" : "MERCHANT";
  const expected = process.env[`NOKMEL_STAGING_${purpose}_MANAGER_WEBHOOK_SECRET`];
  const other = process.env[`NOKMEL_STAGING_${purpose === "STOREFRONT" ? "MERCHANT" : "STOREFRONT"}_MANAGER_WEBHOOK_SECRET`];
  if (!expected || !other || expected === other || !/^[A-Za-z0-9_-]{43,86}$/.test(expected) ||
      !/^[A-Za-z0-9_-]{43,86}$/.test(other)) return false;
  const actual = Buffer.from(secret);
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}
