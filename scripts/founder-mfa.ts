import { openSync, writeSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { ReadStream } from "node:tty";
import { pathToFileURL } from "node:url";
import { eq } from "drizzle-orm";
import { createDatabase } from "../src/db/create-database";
import { users } from "../src/db/schema";
import { AppError, assertPassword, assertUuid } from "../src/modules/identity";
import {
  enrollFounderFromOperator, issueFounderActivationCode, rewrapFounderSeedFromOperator, revokeFounderFromOperator,
} from "../src/modules/identity/mfa";
import { newMfaSeed } from "../src/modules/identity/mfa-secrets";
import { approvedRecoveryTarget, recoverFounderAccount } from "../src/modules/identity/recover-account";

const PLAIN_ACTIONS = ["issue-activation", "enroll", "revoke", "reset", "reset-password", "rewrap"] as const;
type PlainAction = (typeof PLAIN_ACTIONS)[number];

export type FounderMfaInvocation =
  | { action: PlainAction; userId: string }
  | { action: "recover-account"; userId: string; expectedOldEmail: string; newEmail: string };

/**
 * Rejects any non-private execution: CI, redirected output or a missing
 * interactive terminal. All operator actions share this gate.
 */
export function assertPrivateOperatorTty(env: Record<string, string | undefined>): void {
  if (env.CI || !process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY) {
    throw new Error("Operator configuration or arguments are invalid.");
  }
}

/**
 * Strict argument parser. `recover-account` additionally requires the
 * approved database and operator role bindings in the environment; the
 * password is never an argument and never appears here.
 */
export function parseFounderMfaInvocation(
  argv: readonly string[],
  env: Record<string, string | undefined>,
): FounderMfaInvocation | null {
  if (argv.length < 2) return null;
  const [action, rawUserId, ...rest] = argv;
  if (action === "recover-account") {
    if (rest.length !== 2 || !env.FOUNDER_MFA_DATABASE || !env.FOUNDER_MFA_OPERATOR_ROLE) return null;
    return { action, userId: rawUserId, expectedOldEmail: rest[0], newEmail: rest[1] };
  }
  if (rest.length !== 0 || !PLAIN_ACTIONS.includes(action as PlainAction)) return null;
  return { action: action as PlainAction, userId: rawUserId };
}

/** The new password must match on both private entries before any write. */
export function assertPasswordConfirmation(first: unknown, second: unknown): void {
  assertPassword(first);
  assertPassword(second);
  if (first !== second) throw new AppError("invalid_input", 400, { field: "password" });
}

async function main() {
  const argv = process.argv.slice(2);
  const url = process.env.DATABASE_MIGRATION_URL;
  const environment = process.env.FOUNDER_MFA_ENVIRONMENT;
  assertPrivateOperatorTty(process.env);
  if (!url || !environment) throw new Error("Operator configuration or arguments are invalid.");
  const invocation = parseFounderMfaInvocation(argv, process.env);
  if (!invocation) throw new Error("Operator configuration or arguments are invalid.");
  // The recovery is bound to the approved canonical Staging endpoint before
  // any connection or prompt; generic MFA actions keep their own boundaries.
  const recoveryTarget = invocation.action === "recover-account" ? approvedRecoveryTarget(url) : null;
  const userId = assertUuid(invocation.userId, "userId");
  const connection = createDatabase(url);
  const fd = openSync("/dev/tty", "r+");
  const input = new ReadStream(fd);
  // Suppress readline's interactive echo for all prompts while retaining
  // editing and terminal restoration. Private output goes to the TTY only.
  const terminal = createInterface({
    input, output: new Writable({ write(_chunk, _encoding, done) { done(); } }),
    terminal: true, historySize: 0,
  });
  const abort = new AbortController();
  terminal.once("SIGINT", () => abort.abort());

  async function ask(prompt: string) {
    writeSync(fd, prompt);
    try {
      return await terminal.question("", { signal: abort.signal });
    } finally {
      writeSync(fd, "\n");
    }
  }

  try {
    const [user] = await connection.db.select({
      email: users.email, isPlatformAdmin: users.isPlatformAdmin, status: users.status,
    }).from(users).where(eq(users.id, userId));
    if (!user?.isPlatformAdmin || user.status !== "active") throw new AppError("forbidden", 403);
    writeSync(fd, `${invocation.action}: ${environment} / ${user.email} / ${userId}\n`);
    if (invocation.action === "recover-account") {
      writeSync(fd, `New email: ${invocation.newEmail} (expected old email: ${invocation.expectedOldEmail})\n`);
      writeSync(fd, `Verified Staging target: ${recoveryTarget?.database} / ${recoveryTarget?.operatorRole}\n`);
    }
    if (await ask("Confirm environment and independent identity verification (type yes): ") !== "yes") return;

    if (invocation.action === "recover-account") {
      const password = await ask("New password: ");
      assertPasswordConfirmation(password, await ask("Confirm new password: "));
      await recoverFounderAccount(connection.db, {
        rawUserId: userId,
        expectedOldEmail: invocation.expectedOldEmail,
        newEmail: invocation.newEmail,
        password,
        expectedDatabase: process.env.FOUNDER_MFA_DATABASE,
        operatorRole: process.env.FOUNDER_MFA_OPERATOR_ROLE,
      });
      writeSync(fd, "Committed. Password, sessions, MFA factor and recovery codes are reset.\n");
      writeSync(fd, "Post-recovery MFA activation: docs/operations/founder-mfa.md (Account recovery section)\n");
      writeSync(fd, "The owner must now enroll a replacement authenticator and sign in with the new email, the new password and a fresh TOTP step.\n");
    } else if (invocation.action === "issue-activation") {
      const code = await issueFounderActivationCode(connection.db, userId);
      writeSync(fd, `Single-use activation code (expires in 10 minutes):\n${code}\n`);
    } else if (invocation.action === "enroll") {
      const seed = newMfaSeed();
      writeSync(fd, `Enter this key privately in the authenticator (time-based, 6 digits, 30 seconds, SHA-1):\n${seed}\n`);
      const codes = await enrollFounderFromOperator(connection.db, userId, seed, await ask("Authenticator code: "));
      writeSync(fd, `Save these recovery codes offline now; they are shown once:\n${codes.join("\n")}\n`);
    } else if (invocation.action === "rewrap") {
      await rewrapFounderSeedFromOperator(connection.db, userId);
    } else {
      let password: string | undefined;
      if (invocation.action === "reset-password") {
        password = await ask("New password: ");
        assertPasswordConfirmation(password, await ask("Confirm new password: "));
      }
      await revokeFounderFromOperator(connection.db, userId, invocation.action !== "revoke", password);
    }
    writeSync(fd, "Committed.\n");
  } finally {
    terminal.close();
    input.destroy();
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(`Founder MFA command failed: ${error instanceof AppError ? error.code : "operator_failed"}.`);
    process.exitCode = 1;
  });
}
