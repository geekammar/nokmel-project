import { timingSafeEqual } from "node:crypto";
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

/** A single explicitly enrolled, isolated test store. No wildcard or partial enrollment. */
export function stagingManagedEnrollment() {
  const e = process.env;
  const storeId = e.NOKMEL_STAGING_MANAGED_STORE_ID;
  const ownerId = e.NOKMEL_STAGING_MANAGED_OWNER_ID;
  const ownerTelegramId = e.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID;
  const buyerTelegramId = e.NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID;
  const origin = e.NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN;
  const edgeSecret = e.NOKMEL_STAGING_TELEGRAM_EDGE_SECRET;
  if (e.NODE_ENV !== "production" || !isProtectedRenderStaging() ||
      e.NOKMEL_STAGING_MANAGED_BOTS_ENABLED !== "true" || blocksTelegramDuringStagingSimulation() ||
      !e.RENDER_SERVICE_ID || !/^srv-[a-z0-9]+$/.test(e.RENDER_SERVICE_ID) ||
      e.RENDER_SERVICE_ID !== e.NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID ||
      !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(e.APP_ORIGIN ?? "") ||
      !origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin) || origin === e.APP_ORIGIN ||
      !edgeSecret || !/^[A-Za-z0-9_-]{43,86}$/.test(edgeSecret) ||
      !storeId || !uuid.test(storeId) || !ownerId || !uuid.test(ownerId) ||
      !ownerTelegramId || !telegramId.test(ownerTelegramId) ||
      !buyerTelegramId || !telegramId.test(buyerTelegramId) || buyerTelegramId === ownerTelegramId ||
      e.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true" ||
      e.TELEGRAM_STOREFRONT_MANAGER_TOKEN || e.TELEGRAM_MERCHANT_MANAGER_TOKEN ||
      (storeId && !uuid.test(storeId)) || (ownerId && !uuid.test(ownerId)) || Boolean(storeId) !== Boolean(ownerId)) return null;
  // storeId/ownerId remain optional legacy pins for the isolated order-alert
  // fixture only. Enrollment and provisioning are database-scoped.
  return {storeId, ownerId, ownerTelegramId, buyerTelegramId, origin, edgeSecret};
}

export function allowsStagingManagedOwner(storeId: string, ownerId: string): boolean {
  // This synchronous helper is only an early route/UI filter. Persistent
  // store/owner eligibility is always checked with the database by
  // activeManagedOwner before managed work. Do not treat an environment pin as
  // enrollment (or require every eligible store to be added to Render).
  void storeId;
  void ownerId;
  return true;
}

const managerPath = /^\/api\/channels\/managed\/telegram\/(?:storefront|merchant)\/webhook$/;
const childPath = /^\/api\/channels\/(?:notification\/)?telegram\/([0-9a-f-]+)\/webhook$/;

export function acceptsStagingTelegramEdge(path: string, method?: string, search?: string, proof?: string | null): boolean {
  const scope = stagingManagedEnrollment();
  const child = childPath.exec(path);
  if (!scope || method !== "POST" || search !== "" ||
      (!managerPath.test(path) && !(child && uuid.test(child[1]))) ||
      !proof || proof.length !== scope.edgeSecret.length) return false;
  const actual = Buffer.from(proof);
  const expected = Buffer.from(scope.edgeSecret);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
