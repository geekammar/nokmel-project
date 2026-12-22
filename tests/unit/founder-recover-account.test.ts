import { expect, test } from "vitest";
import {
  assertPasswordConfirmation,
  assertPrivateOperatorTty,
  parseFounderMfaInvocation,
} from "../../scripts/founder-mfa";

test("operator invocation requires a private interactive terminal and rejects CI", () => {
  // CI is rejected by construction.
  expect(() => assertPrivateOperatorTty({ CI: "true" })).toThrow(/Operator configuration/);
  // Under vitest stdin/stdout/stderr are not TTYs, so the local run is
  // rejected as well; only a real private terminal passes.
  expect(() => assertPrivateOperatorTty({})).toThrow(/Operator configuration/);
});

test("invocation parser keeps a strict argument shape and never carries a password", () => {
  expect(parseFounderMfaInvocation(["reset-password", "uuid"], {})).toEqual({ action: "reset-password", userId: "uuid" });
  expect(parseFounderMfaInvocation(["revoke", "uuid"], {})).toEqual({ action: "revoke", userId: "uuid" });
  expect(parseFounderMfaInvocation(["issue-activation", "uuid"], {})).toEqual({ action: "issue-activation", userId: "uuid" });
  expect(parseFounderMfaInvocation(["unknown", "uuid"], {})).toBeNull();
  expect(parseFounderMfaInvocation(["revoke"], {})).toBeNull();
  expect(parseFounderMfaInvocation(["revoke", "uuid", "extra"], {})).toBeNull();

  const env = { FOUNDER_MFA_DATABASE: "nokmel_staging_clean", FOUNDER_MFA_OPERATOR_ROLE: "nokmel_operator" };
  expect(parseFounderMfaInvocation(["recover-account", "uuid", "old@example.test", "new@example.test"], env)).toEqual({
    action: "recover-account", userId: "uuid", expectedOldEmail: "old@example.test", newEmail: "new@example.test",
  });
  // The approved database and operator role bindings are mandatory.
  expect(parseFounderMfaInvocation(["recover-account", "uuid", "old@example.test", "new@example.test"], {})).toBeNull();
  expect(parseFounderMfaInvocation(["recover-account", "uuid", "old@example.test", "new@example.test", "extra"], env)).toBeNull();
  expect(parseFounderMfaInvocation(["recover-account", "uuid", "old@example.test"], env)).toBeNull();

  // The parsed invocation exposes identity fields only; no credential
  // position exists anywhere in the operator arguments.
  const parsed = parseFounderMfaInvocation(["recover-account", "uuid", "old@example.test", "new@example.test"], env);
  expect(Object.keys(parsed ?? {})).toEqual(["action", "userId", "expectedOldEmail", "newEmail"]);
});

test("password confirmation requires two matching private entries", () => {
  const mismatch = () => assertPasswordConfirmation("correct horse battery staple", "different horse battery staple");
  expect(mismatch).toThrow(Error);
  try {
    mismatch();
    expect.unreachable();
  } catch (error) {
    expect(error).toMatchObject({ code: "invalid_input", field: "password" });
  }
  // Entries below the password policy are rejected before any comparison.
  expect(() => assertPasswordConfirmation("short", "short")).toThrow(Error);
  expect(() => assertPasswordConfirmation("correct horse battery staple", "correct horse battery staple")).not.toThrow();
});
