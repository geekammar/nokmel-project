import { createDatabase } from "../src/db/create-database";
import { bootstrapFirstAdmin } from "../src/modules/identity/bootstrap-admin";

async function readPassword(): Promise<string> {
  const configured = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (configured) return configured;
  if (process.stdin.isTTY) {
    throw new Error("Set BOOTSTRAP_ADMIN_PASSWORD or pipe the password on stdin.");
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function main() {
  const url = process.env.DATABASE_MIGRATION_URL ?? process.env.DATABASE_URL;
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
  if (!url || !email) {
    console.error("DATABASE_MIGRATION_URL (or DATABASE_URL) and BOOTSTRAP_ADMIN_EMAIL are required.");
    process.exitCode = 1;
    return;
  }

  const password = await readPassword();
  const connection = createDatabase(url);
  try {
    const admin = await bootstrapFirstAdmin(connection.db, { email, password });
    console.log(`Created platform admin ${admin.id}.`);
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  const code =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : "bootstrap_failed";
  console.error(`Bootstrap failed: ${code}.`);
  process.exitCode = 1;
});
