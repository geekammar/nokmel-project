import { normalizeDestination, type ShippingZone } from "../stores";

export const SHIPPING_ZONE_BUTTON_LIMIT = 8;

export function matchShippingZones(zones: ShippingZone[], query: string | null): ShippingZone[] {
  if (query === null) return zones;
  const normalized = normalizeDestination(query);
  if (normalized.length < 2) return [];

  return zones.flatMap((zone) => {
    const names = [zone.nameAr, zone.nameEn, ...zone.destinations].map(normalizeDestination);
    if (names.includes(normalized)) return [{ zone, rank: 0 }];
    if (names.some((name) => name.split(" ").some((word) => word.startsWith(normalized)) ||
        name.startsWith(normalized))) return [{ zone, rank: 1 }];
    return [];
  }).sort((left, right) => left.rank - right.rank).map(({ zone }) => zone);
}
