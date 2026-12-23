import { expect, test } from "vitest";
import {
  assertPasswordConfirmation,
  assertPrivateOperatorTty,
  parseFounderMfaInvocation,
} from "../../scripts/founder-mfa";
import {
  approvedRecoveryTarget, RECOVERY_STAGING_DATABASE, RECOVERY_STAGING_ENDPOINT_PIN,
  RECOVERY_STAGING_OPERATOR_ROLE,
} from "../../src/modules/identity/recover-account";

const CANONICAL_SHAPED_URL =
  `postgresql://${RECOVERY_STAGING_OPERATOR_ROLE}:secret@ep-restless-paper-123456.c-9.us-east-2.aws.neon.tech/${RECOVERY_STAGING_DATABASE}?sslmode=require`;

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

test("endpoint guard pins the exact verified Staging endpoint and rejects everything else", () => {
  // The pin is the same SHA-256 fingerprint committed in the two reviewed
  // operator records (scripts/ops/staging-afnan/plan.mts and
  // scripts/ops/staging-inbox/run.mts) over the ordered tuple
  // [hostname, database, role, "nokmel_render_staging"].
  expect(RECOVERY_STAGING_ENDPOINT_PIN).toMatch(/^[0-9a-f]{64}$/);
  expect(RECOVERY_STAGING_ENDPOINT_PIN).toBe("ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4");

  // No synthetic hostname can satisfy the pin: acceptance is only possible
  // with the exact verified endpoint, which tests never possess.
  expect(() => approvedRecoveryTarget(CANONICAL_SHAPED_URL))
    .toThrowError(expect.objectContaining({ code: "wrong_database_target" }) as unknown as Error);

  // A DIFFERENT valid Neon direct hostname carrying the same database and
  // role is rejected by the endpoint pin before any connection.
  for (const other of [
    "ep-different-branch-000001.c-9.us-east-2.aws.neon.tech",
    "ep-restless-paper-123456.c-9.eu-west-1.aws.neon.tech",
    "ep-restless-paper-654321.c-9.us-east-2.aws.neon.tech",
  ]) {
    const url = CANONICAL_SHAPED_URL.replace("ep-restless-paper-123456.c-9.us-east-2.aws.neon.tech", other);
    try {
      approvedRecoveryTarget(url);
      expect.unreachable(`expected rejection for ${other}`);
    } catch (error) {
      expect(error).toMatchObject({ code: "wrong_database_target", status: 403 });
    }
  }

  // Everything else — Production-shaped or otherwise — is rejected as well.
  const rejected: Array<{ name: string; url: unknown }> = [
    { name: "pooler endpoint", url: CANONICAL_SHAPED_URL.replace("ep-restless-paper-123456.c-9.us-east-2", "ep-restless-paper-123456-pooler.us-east-2") },
    { name: "plain host", url: CANONICAL_SHAPED_URL.replace("ep-restless-paper-123456.c-9.us-east-2.aws.neon.tech", "db.example.com") },
    { name: "loopback host", url: CANONICAL_SHAPED_URL.replace("ep-restless-paper-123456.c-9.us-east-2.aws.neon.tech", "127.0.0.1:5432") },
    { name: "production database", url: CANONICAL_SHAPED_URL.replace(RECOVERY_STAGING_DATABASE, "nokmel_production") },
    { name: "runtime role", url: CANONICAL_SHAPED_URL.replace(RECOVERY_STAGING_OPERATOR_ROLE, "nokmel_runtime") },
    { name: "disabled TLS", url: CANONICAL_SHAPED_URL.replace("sslmode=require", "sslmode=disable") },
    { name: "unexpected parameter", url: CANONICAL_SHAPED_URL + "&options=-c%20search_path%3Dpublic" },
    { name: "fragment", url: CANONICAL_SHAPED_URL + "#fragment" },
    { name: "wrong protocol", url: CANONICAL_SHAPED_URL.replace("postgresql:", "http:") },
    { name: "custom port", url: CANONICAL_SHAPED_URL.replace(".neon.tech/", ".neon.tech:6432/") },
    { name: "not a URL", url: 42 },
    { name: "missing URL", url: undefined },
  ];
  for (const { name, url } of rejected) {
    try {
      approvedRecoveryTarget(url);
      expect.unreachable(`expected rejection: ${name}`);
    } catch (error) {
      expect(error, name).toMatchObject({ code: "wrong_database_target", status: 403 });
    }
  }
});
