export type ShippingPricingMode = "free" | "fixed" | "area";

/** Only a synthetic flat-rate row represents one price for all delivery addresses. */
export function classifyShippingPricing(
  configuredZoneId: string | null,
  zone: { id: string; enabled: boolean; flatRate: boolean; feeMinor: number } | null | undefined,
): ShippingPricingMode | null {
  if (configuredZoneId === null) return "area";
  if (!zone || zone.id !== configuredZoneId || !zone.enabled) return null;
  return zone.flatRate ? (zone.feeMinor === 0 ? "free" : "fixed") : "area";
}
