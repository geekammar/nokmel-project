import { expect, test } from "vitest";
import { assertMemberRole } from "../../src/modules/stores/validation";
import { isMerchantWriter, isSupportedMerchantRole } from "../../src/modules/identity/merchant-roles";

test("only the roles implemented by this release are recognized and granted writes", () => {
  for (const role of ["owner", "member"]) {
    expect(isSupportedMerchantRole(role)).toBe(true);
    expect(isMerchantWriter(role)).toBe(true);
  }

  expect(isSupportedMerchantRole("viewer")).toBe(true);
  expect(isMerchantWriter("viewer")).toBe(false);
  expect(() => assertMemberRole("viewer")).toThrow();
  expect(assertMemberRole("owner")).toBe("owner");
  expect(assertMemberRole("member")).toBe("member");

  for (const role of ["future_role", "MEMBER", "", null, undefined, { role: "owner" }]) {
    expect(isSupportedMerchantRole(role)).toBe(false);
    expect(isMerchantWriter(role)).toBe(false);
  }
});
