import { CATEGORY_CREATE_TAB_PREFIX } from "@/shared/category-create-recovery";
import { SHIPPING_ZONE_CREATE_TAB_PREFIX } from "@/shared/shipping-zone-create";

// The existing quick-product flow is the sole tab-storage draft exception.
// On a confirmed account boundary remove merchant-entered data, but preserve
// an opaque, scope-bound warning if a create/publish may have reached the server.
export const reviewedProductsRequired = "review-products-before-creating-again";
const quickProductPrefix = "nokmel:quick-product:";

export function redactMerchantTabDrafts(storage?: Storage): void {
  try {
    const tab = storage ?? window.sessionStorage;
    // Iterate backwards because removing an item changes the key indexes.
    for (let index = tab.length - 1; index >= 0; index--) {
      const key = tab.key(index);
      if (!key) continue;
      if (key.startsWith(CATEGORY_CREATE_TAB_PREFIX) || key.startsWith(SHIPPING_ZONE_CREATE_TAB_PREFIX)) {
        tab.removeItem(key);
        continue;
      }
      if (!key.startsWith(quickProductPrefix)) continue;
      if (key.endsWith(":recovery")) {
        // Intentionally cannot decode as an attempt. ProductCreateForm then
        // asks the authorized merchant to review Products before starting over.
        tab.setItem(key, reviewedProductsRequired);
      } else tab.removeItem(key);
    }
  } catch { /* Storage may be disabled, but must never block signing out. */ }
}
