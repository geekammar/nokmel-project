import { AppError, assertUuid } from "../identity";

export type BuyerActor = {
  buyerId: string;
  storeId: string;
};

export function assertBuyerActor(value: unknown): BuyerActor {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("forbidden", 403);
  }
  const record = value as Record<string, unknown>;
  try {
    return {
      buyerId: assertUuid(record.buyerId, "buyerId"),
      storeId: assertUuid(record.storeId, "storeId"),
    };
  } catch {
    throw new AppError("forbidden", 403);
  }
}
