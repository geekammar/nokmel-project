import { expect, test } from "vitest";
import { isStoreRouteUnavailable } from "../../src/app/[locale]/_lib/store-route-unavailable";
import { AppError } from "../../src/modules/identity/errors";

test("merchant routes consistently recover without disclosing membership", () => {
  for (const code of ["forbidden", "membership_revoked", "not_found", "invalid_input"] as const) {
    expect(isStoreRouteUnavailable(new AppError(code, 403))).toBe(true);
  }
  expect(isStoreRouteUnavailable(new Error("database unavailable"))).toBe(false);
  expect(isStoreRouteUnavailable(new AppError("store_suspended", 403))).toBe(false);
});
