import { expect, test } from "vitest";
import { CATEGORY_CREATE_TAB_PREFIX } from "../../src/shared/category-create-recovery";
import {
  categoryCreateExpected, categoryCreateProof, categoryCreateScope, checkpointCategoryCreate,
  exactCategoryCreateInput, finishCategoryCreate, freezeCategoryCreate, readCategoryCreateMarker,
} from "../../src/ui/category-create-tab";
import { redactMerchantTabDrafts } from "../../src/ui/merchant-tab-privacy";
import { isConfirmedCreatedCategory } from "../../src/ui/use-category-creation";

function tabStorage() {
  const data = new Map<string, string>();
  const storage: Storage = {
    clear: () => data.clear(), getItem: key => data.get(key) ?? null,
    get length() { return data.size; }, key: index => [...data.keys()][index] ?? null,
    removeItem: key => { data.delete(key); }, setItem: (key, value) => { data.set(key, value); },
  };
  return { storage, data };
}

test("category checkpoint writes only an opaque key and freezes exact request while scope is active", async () => {
  const { storage, data } = tabStorage();
  const scope = await categoryCreateScope("store-id", "session-token");
  const alternate = await categoryCreateScope("other-store-id", "session-token");
  const newSession = await categoryCreateScope("store-id", "new-session-token");
  expect(scope).toMatch(new RegExp(`^${CATEGORY_CREATE_TAB_PREFIX}[a-f0-9]{64}$`));
  expect(new Set([scope, alternate, newSession]).size).toBe(3);
  const key = crypto.randomUUID();
  const input = { nameAr: "", nameEn: "private synthetic name", slug: "private-slug", enabled: true };
  const marker = { key, proof: await categoryCreateProof("session-token", scope, key, input) };
  checkpointCategoryCreate(scope, marker, storage);
  const frozen = freezeCategoryCreate(scope, marker, input);
  input.nameEn = "changed draft";
  expect(exactCategoryCreateInput(frozen, scope, marker)).toMatchObject({ nameEn: "private synthetic name" });
  expect(Object.isFrozen(exactCategoryCreateInput(frozen, scope, marker))).toBe(true);
  expect([...data]).toEqual([[scope, marker.key + "." + marker.proof]]);
  expect([...data][0][1]).not.toContain(await categoryCreateExpected(frozen.input));
  expect(await categoryCreateProof("session-token", scope, key, { ...frozen.input, nameEn: "  private   synthetic name " })).toBe(marker.proof);
  expect(await categoryCreateProof("different-session", scope, key, frozen.input)).not.toBe(marker.proof);
  expect(() => checkpointCategoryCreate(scope, { ...marker, key: crypto.randomUUID() }, storage)).toThrow("category_recovery_unavailable");
  expect(() => finishCategoryCreate(scope, { ...marker, key: crypto.randomUUID() }, storage)).toThrow("category_recovery_unavailable");
  expect(exactCategoryCreateInput(frozen, alternate, marker)).toBeNull();
  expect(exactCategoryCreateInput(frozen, scope, { ...marker, key: crypto.randomUUID() })).toBeNull();
  expect(readCategoryCreateMarker(scope, storage)).toEqual(marker);
  finishCategoryCreate(scope, marker, storage);
  expect([...data]).toEqual([]);
});

test("account boundary discards the opaque category checkpoint without touching unrelated storage", async () => {
  const { storage, data } = tabStorage();
  const scope = await categoryCreateScope("store-id", "session-token");
  const key = crypto.randomUUID();
  const proof = await categoryCreateProof("session-token", scope, key, { nameAr: "", nameEn: "private", enabled: true });
  checkpointCategoryCreate(scope, { key, proof }, storage);
  storage.setItem("unrelated", "keep");
  redactMerchantTabDrafts(storage);
  expect([...data]).toEqual([["unrelated", "keep"]]);
});

test("only well-formed confirmed categories in the active store can finish recovery", () => {
  const category = { storeId: "store A", id: crypto.randomUUID(), slug: "candles", nameAr: "", nameEn: "Candles", revision: 0, enabled: true, automaticLink: true };
  expect(isConfirmedCreatedCategory(category, "store A")).toBe(true);
  expect(isConfirmedCreatedCategory(category, "store B")).toBe(false);
  expect(isConfirmedCreatedCategory({ ...category, revision: -1 }, "store A")).toBe(false);
  expect(isConfirmedCreatedCategory({ ...category, revision: 1 }, "store A")).toBe(false);
  expect(isConfirmedCreatedCategory({ id: category.id }, "store A")).toBe(false);
});
