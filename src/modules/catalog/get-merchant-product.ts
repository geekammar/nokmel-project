import type { Database } from "@/db/types";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type MerchantAccess,
  type Principal,
} from "../identity";
import { loadMerchantProduct, type MerchantProduct } from "./load-product";
import { assertProductId } from "./validation";

export async function getMerchantProduct(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  productIdValue: unknown,
): Promise<{ product: MerchantProduct; access: MerchantAccess }> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const productId = assertProductId(productIdValue);
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const product = await loadMerchantProduct(db, storeId, productId);
  if (!product) throw new AppError("not_found", 404);
  return { product, access };
}
