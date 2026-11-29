import { AppError } from "../identity";

export const ON_HAND_MAX = 1_000_000;

export function assertOnHand(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > ON_HAND_MAX) {
    throw new AppError("invalid_input", 400, { field: "onHand" });
  }
  return parsed;
}
