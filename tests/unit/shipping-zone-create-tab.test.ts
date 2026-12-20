import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { redactMerchantTabDrafts } from "../../src/ui/merchant-tab-privacy";
import { readShippingZoneCreateMarker, setShippingZoneCreateMarker, shippingZoneCreateScope, shippingZoneCreateCommitment } from "../../src/ui/shipping-zone-create-tab";
import { SHIPPING_ZONE_CREATE_TAB_PREFIX } from "../../src/shared/shipping-zone-create";

test("shipping create recovery keeps only a purpose-scoped UUID and clears it on account boundary", async () => {
  const values = new Map<string, string>([["unrelated:setting", "untouched"]]);
  const tab: Storage = {
    get length() { return values.size; },
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
    clear() { values.clear(); },
  };
  const key = randomUUID();
  const scope = await shippingZoneCreateScope("test-store", "test-session-csrf");
  expect(scope).toMatch(new RegExp(`^${SHIPPING_ZONE_CREATE_TAB_PREFIX}[0-9a-f]{64}$`));
  expect(scope).not.toContain("test-store");
  expect(scope).not.toContain("test-session-csrf");
  const commitment = await shippingZoneCreateCommitment(scope, key, "1".repeat(64), "test-session-csrf");
  const marker = { key, commitment };
  expect(commitment).toMatch(/^[a-f0-9]{64}$/);
  expect(await shippingZoneCreateCommitment(scope, key, "2".repeat(64), "test-session-csrf")).not.toBe(commitment);
  expect(await shippingZoneCreateCommitment(scope, key, "1".repeat(64), "other-csrf")).not.toBe(commitment);
  setShippingZoneCreateMarker(scope, marker, tab);
  expect(readShippingZoneCreateMarker(scope, tab)).toEqual(marker);
  expect(readShippingZoneCreateMarker(await shippingZoneCreateScope("test-store", "other-csrf"), tab)).toBeNull();
  expect(readShippingZoneCreateMarker(await shippingZoneCreateScope("different-store", "test-session-csrf"), tab)).toBeNull();
  expect([...values.values()]).toEqual(["untouched", JSON.stringify(marker)]);
  redactMerchantTabDrafts(tab);
  expect(readShippingZoneCreateMarker(scope, tab)).toBeNull();
  expect(values).toEqual(new Map([["unrelated:setting", "untouched"]]));
});
