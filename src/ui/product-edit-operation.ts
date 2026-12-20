export type ProductEditAction = "save" | "publish" | "archive";

export type ProductEditOperation = Readonly<{
  action: ProductEditAction;
  payload: Readonly<Record<string, unknown> & {
    expectedRevision: number;
    operationKey: string;
  }>;
}>;

export function startProductEditOperation(
  action: ProductEditAction,
  expectedRevision: number,
  operationKey: string,
  fields: Readonly<Record<string, string | boolean | number>> = {},
  imageMediaIds?: readonly string[],
): ProductEditOperation {
  return Object.freeze({
    action,
    payload: Object.freeze({
      ...fields,
      ...(imageMediaIds !== undefined && { imageMediaIds: Object.freeze([...imageMediaIds]) }),
      expectedRevision,
      operationKey,
    }),
  });
}

/** A replay can return the latest product, not the original receipt's revision. */
export function productEditReceipt(
  operation: ProductEditOperation,
  targetProductId: string,
  product: { id: string; revision: number; status: string; imageMediaIds: string[]; onHand?: number } | undefined,
  cleanPublishOnHand?: number,
): "confirmed" | "review" | "unknown" {
  if (!product || typeof product.id !== "string" || !Number.isSafeInteger(product.revision)
      || !["draft", "published", "archived"].includes(product.status) || !Array.isArray(product.imageMediaIds)) {
    return "unknown";
  }
  // Inventory can change independently of product revision. Never leave a
  // confirmed but stale count editable after reading a current replay result.
  const submittedOnHand = typeof operation.payload.onHand === "number"
    ? operation.payload.onHand : operation.action === "publish" ? cleanPublishOnHand : undefined;
  if (submittedOnHand !== undefined && !Number.isSafeInteger(product.onHand)) return "unknown";
  if (product.id !== targetProductId || product.revision !== operation.payload.expectedRevision + 1
      || (submittedOnHand !== undefined && product.onHand !== submittedOnHand)
      || (operation.action === "publish" && product.status !== "published")
      || (operation.action === "archive" && product.status !== "archived")) return "review";
  return "confirmed";
}

export function productEditFailure(code: string, retrying: boolean): "unknown" | "review" | "definite" {
  if (code === "network" || code === "internal" || (retrying && code === "offline_before_send")) return "unknown";
  if (code === "stale_revision" || code === "conflict" || retrying) return "review";
  return "definite";
}
