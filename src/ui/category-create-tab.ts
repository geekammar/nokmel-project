import { CATEGORY_CREATE_TAB_PREFIX, categoryCreateIntent, type CategoryCreateInput } from "@/shared/category-create-recovery";
import { canonicalDigest, opaqueTabScope, sessionRecoveryProof } from "./create-recovery-proof";

export type CategoryCreateMarker = Readonly<{ key: string; proof: string }>;
export type FrozenCategoryCreate = Readonly<{ scope: string; marker: CategoryCreateMarker; input: CategoryCreateInput }>;

const markerShape = /^([a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12})\.([a-f\d]{64})$/;
const domain = "category-create-recovery:v1";
const canonical = (input: CategoryCreateInput) => JSON.stringify(categoryCreateIntent(input));

export function categoryCreateScope(storeId: string, csrf: string) {
  return opaqueTabScope(CATEGORY_CREATE_TAB_PREFIX, domain, storeId, csrf);
}

export function categoryCreateExpected(input: CategoryCreateInput) {
  return canonicalDigest(canonical(input));
}

export function categoryCreateProof(csrf: string, scope: string, key: string, input: CategoryCreateInput) {
  return sessionRecoveryProof(domain, scope, key, canonical(input), csrf);
}

export function readCategoryCreateMarker(scope: string, tab: Storage = sessionStorage): CategoryCreateMarker | null {
  const value = tab.getItem(scope);
  if (value === null) return null;
  const match = markerShape.exec(value);
  if (!match) throw new Error("invalid_category_recovery_marker");
  return { key: match[1], proof: match[2] };
}

export function checkpointCategoryCreate(scope: string, marker: CategoryCreateMarker, tab: Storage = sessionStorage) {
  const value = marker.key + "." + marker.proof;
  if (!markerShape.test(value) || readCategoryCreateMarker(scope, tab) !== null) throw new Error("category_recovery_unavailable");
  tab.setItem(scope, value);
  if (tab.getItem(scope) !== value) throw new Error("category_recovery_unavailable");
}

export function freezeCategoryCreate(scope: string, marker: CategoryCreateMarker, input: CategoryCreateInput): FrozenCategoryCreate {
  return Object.freeze({ scope, marker: Object.freeze({ ...marker }), input: Object.freeze({ ...input }) });
}

export function exactCategoryCreateInput(frozen: FrozenCategoryCreate | undefined, scope: string, marker: CategoryCreateMarker) {
  return frozen?.scope === scope && frozen.marker.key === marker.key && frozen.marker.proof === marker.proof ? frozen.input : null;
}

export function finishCategoryCreate(scope: string, marker: CategoryCreateMarker, tab: Storage = sessionStorage) {
  if (tab.getItem(scope) !== marker.key + "." + marker.proof) throw new Error("category_recovery_unavailable");
  tab.removeItem(scope);
  if (readCategoryCreateMarker(scope, tab) !== null) throw new Error("category_recovery_unavailable");
}
