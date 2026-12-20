import { expect, test } from "vitest";
import { isMerchantWriter, isSupportedMerchantRole } from "../../src/modules/identity/merchant-roles";

test("only the roles implemented by this release are recognized and granted writes", () => {
  for (const role of ["owner", "member"]) {
    expect(isSupportedMerchantRole(role)).toBe(true);
    expect(isMerchantWriter(role)).toBe(true);
  }

  for (const role of ["future_role", "MEMBER", "", null, undefined, { role: "owner" }]) {
    expect(isSupportedMerchantRole(role)).toBe(false);
    expect(isMerchantWriter(role)).toBe(false);
  }
});
