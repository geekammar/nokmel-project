import { openSync, writeSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { ReadStream } from "node:tty";
import { eq } from "drizzle-orm";
import { createDatabase } from "../src/db/create-database";
import { users } from "../src/db/schema";
import { AppError, assertUuid } from "../src/modules/identity";
import {
  enrollFounderFromOperator, issueFounderActivationCode, rewrapFounderSeedFromOperator, revokeFounderFromOperator,
} from "../src/modules/identity/mfa";
import { newMfaSeed } from "../src/modules/identity/mfa-secrets";

async function main() {
  const [action, rawId] = process.argv.slice(2);
  const url = process.env.DATABASE_MIGRATION_URL;
  const environment = process.env.FOUNDER_MFA_ENVIRONMENT;
  if (process.env.CI || !process.stdin.isTTY || !process.stdout.isTTY || !process.stderr.isTTY
    || !url || !environment || process.argv.length !== 4
    || !["issue-activation", "enroll", "revoke", "reset", "reset-password", "rewrap"].includes(action)) {
    throw new Error("Operator configuration or arguments are invalid.");
  }
  const userId = assertUuid(rawId, "userId");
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
    writeSync(fd, `${action}: ${environment} / ${user.email} / ${userId}\n`);
    if (await ask("Confirm environment and independent identity verification (type yes): ") !== "yes") return;

    if (action === "issue-activation") {
      const code = await issueFounderActivationCode(connection.db, userId);
      writeSync(fd, `Single-use activation code (expires in 10 minutes):\n${code}\n`);
    } else if (action === "enroll") {
      const seed = newMfaSeed();
      writeSync(fd, `Enter this key privately in the authenticator (time-based, 6 digits, 30 seconds, SHA-1):\n${seed}\n`);
      const codes = await enrollFounderFromOperator(connection.db, userId, seed, await ask("Authenticator code: "));
      writeSync(fd, `Save these recovery codes offline now; they are shown once:\n${codes.join("\n")}\n`);
    } else if (action === "rewrap") {
      await rewrapFounderSeedFromOperator(connection.db, userId);
    } else {
      let password: string | undefined;
      if (action === "reset-password") {
        password = await ask("New password: ");
        if (password !== await ask("Confirm new password: ")) throw new AppError("invalid_input", 400);
      }
      await revokeFounderFromOperator(connection.db, userId, action !== "revoke", password);
    }
    writeSync(fd, "Committed.\n");
  } finally {
    terminal.close();
    input.destroy();
    await connection.close();
  }
}

main().catch((error: unknown) => {
  console.error(`Founder MFA command failed: ${error instanceof AppError ? error.code : "operator_failed"}.`);
  process.exitCode = 1;
});
