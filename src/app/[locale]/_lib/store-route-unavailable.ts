import { AppError } from "@/modules/identity/errors";

// A revoked membership, an absent store, and a store this account never had
// access to all get the same localized unavailable page, including on client
// navigation where Next may reuse the store layout. Unexpected errors propagate.
export function isStoreRouteUnavailable(error: unknown): boolean {
  return error instanceof AppError && (
    error.code === "forbidden" || error.code === "not_found" ||
    error.code === "invalid_input" || error.code === "membership_revoked"
  );
}
