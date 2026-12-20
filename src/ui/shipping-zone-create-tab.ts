import { SHIPPING_ZONE_CREATE_TAB_PREFIX } from "@/shared/shipping-zone-create";
import { opaqueTabScope, sessionRecoveryProof } from "./create-recovery-proof";

const operationUuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/;
const proofHex = /^[a-f\d]{64}$/;

export type ShippingZoneCreateMarker = { key: string; commitment: string };

export function shippingZoneCreateScope(storeId: string, csrf: string): Promise<string> {
  return opaqueTabScope(SHIPPING_ZONE_CREATE_TAB_PREFIX, "shipping-zone-create:v1", storeId, csrf);
}

export function shippingZoneCreateCommitment(scope: string, key: string, digest: string, csrf: string): Promise<string> {
  return sessionRecoveryProof("shipping-zone-create-recovery:v1", scope, key, digest, csrf);
}

export function matchesShippingZoneMarker(a: ShippingZoneCreateMarker | null, b: ShippingZoneCreateMarker): boolean {
  return a?.key === b.key && a.commitment === b.commitment;
}

export function readShippingZoneCreateMarker(scope: string, tab: Storage = sessionStorage): ShippingZoneCreateMarker | null {
  const value = tab.getItem(scope);
  if (value === null) return null;
  if (value.length > 150) throw new Error("invalid_zone_recovery_marker");
  const marker = JSON.parse(value) as Partial<ShippingZoneCreateMarker> | null;
  if (!marker || typeof marker.key !== "string" || !operationUuid.test(marker.key) ||
      typeof marker.commitment !== "string" || !proofHex.test(marker.commitment)) {
    throw new Error("invalid_zone_recovery_marker");
  }
  return { key: marker.key, commitment: marker.commitment };
}

export function setShippingZoneCreateMarker(scope: string, marker: ShippingZoneCreateMarker, tab: Storage = sessionStorage): void {
  if (!operationUuid.test(marker.key) || !proofHex.test(marker.commitment) || readShippingZoneCreateMarker(scope, tab) !== null) {
    throw new Error("zone_recovery_unavailable");
  }
  tab.setItem(scope, JSON.stringify(marker));
  if (!matchesShippingZoneMarker(readShippingZoneCreateMarker(scope, tab), marker)) throw new Error("zone_recovery_unavailable");
}

export function clearShippingZoneCreateMarker(scope: string, marker: ShippingZoneCreateMarker, tab: Storage = sessionStorage): void {
  if (!matchesShippingZoneMarker(readShippingZoneCreateMarker(scope, tab), marker)) throw new Error("zone_recovery_unavailable");
  tab.removeItem(scope);
  if (readShippingZoneCreateMarker(scope, tab) !== null) throw new Error("zone_recovery_unavailable");
}
