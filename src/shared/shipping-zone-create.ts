import { uniqueShippingDestinations } from "./shipping-destination";

export const SHIPPING_ZONE_CREATE_TAB_PREFIX = "nokmel:shipping-zone-create:";
export const SHIPPING_ZONE_CREATE_KEY_HEADER = "x-nokmel-operation-key";
export const SHIPPING_ZONE_CREATE_DIGEST_HEADER = "x-nokmel-command-digest";

export type ShippingZoneCreateValues = {
  nameAr: string;
  nameEn: string;
  feeMinor: number;
  destinations: readonly string[];
  enabled: boolean;
};

export function canonicalShippingZoneCreateValues(values: ShippingZoneCreateValues): string {
  const text = (value: string) => value.trim().replace(/\s+/g, " ");
  return JSON.stringify([
    text(values.nameAr), text(values.nameEn), values.feeMinor,
    uniqueShippingDestinations(values.destinations.map(text)), values.enabled,
  ]);
}

export type ShippingZoneCreateReceipt =
  | { status: "missing" | "review" }
  | { status: "saved"; id: string; feeMinor: number }
  | { status: "previously-saved"; id: string; feeMinor: number; commandDigest: string };
