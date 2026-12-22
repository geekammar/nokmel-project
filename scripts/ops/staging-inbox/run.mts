import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { checkServerIdentity } from "node:tls";
import postgres from "postgres";

const fixtureLogin = "nokmel_staging_inbox_fixture";
const database = "nokmel_staging_clean";
const definer = "nokmel_migrator";
// Same independent target fingerprint as the reviewed isolated Staging
// migration. It proves a host pin, not possession or use of its credential.
const targetFingerprint = "ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4";
const fail = () => { throw new Error("Staging inbox credential or operator preflight failed."); };

export function validateInboxTransport(connection: string, host: string) {
  if (!/^ep-[a-z0-9-]+\.c-[0-9]+\.[a-z0-9-]+\.aws\.neon\.tech$/.test(host) || host.split(".")[0].endsWith("-pooler")) fail();
  const pinned = createHash("sha256").update(JSON.stringify([host, database, definer, "nokmel_render_staging"])).digest("hex");
  if (pinned !== targetFingerprint) fail();
  const url = new URL(connection);
  const keys = [...url.searchParams.keys()].sort().join(",");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== host ||
      url.pathname !== "/" + database || url.username !== fixtureLogin ||
      (url.port && url.port !== "5432") || !url.password || url.hash ||
      keys !== "channel_binding,sslmode" || url.searchParams.get("channel_binding") !== "require" ||
      !["require", "verify-full"].includes(url.searchParams.get("sslmode") || "")) fail();
  return connection;
}

async function main() {
  const op = process.env.OPERATION;
  if (op !== "plan" && op !== "apply") fail();
  const host = process.env.EXPECTED_HOST || "";
  const url = validateInboxTransport(process.env.FIXTURE_DATABASE_URL || "", host);
  const setup = readFileSync(new URL("./install.sql", import.meta.url), "utf8");
  const source = setup.match(/AS \$fixture\$([\s\S]*?)\$fixture\$;/)?.[1];
  if (!source) fail();
  const acl = readFileSync(new URL("./preflight.sql", import.meta.url), "utf8");
  const client = postgres(url, { max: 1, prepare: false, connect_timeout: 8, channel_binding: "require",
    onnotice: () => {}, ssl: { rejectUnauthorized: true, minVersion: "TLSv1.2",
      checkServerIdentity: (_name, cert) => checkServerIdentity(host, cert) } });
  try {
    const result = await client.begin(async tx => {
      if (op === "plan") await tx`set transaction read only`;
      await tx`set local search_path = pg_catalog, pg_temp`;
      await tx`set local statement_timeout = '15s'`;
      await tx`set local lock_timeout = '3s'`;
      const rows = await tx.unsafe(acl, [database, fixtureLogin, definer]);
      if (rows.length !== 1 || rows[0]?.source !== source) fail();
      const [row] = await tx`select nokmel_private.seed_staging_inbox_once(${op === "apply"}::boolean) as result`;
      const answers = op === "plan" ? ["ready", "already-seeded"] : ["seeded", "already-seeded"];
      if (typeof row?.result !== "string" || !answers.includes(row.result)) fail();
      return row.result;
    });
    // Never expose the driver error, connection, source, or any row contents.
    console.log(JSON.stringify({ operation: op, result }));
  } finally {
    await client.end({ timeout: 3 });
  }
}

if (import.meta.main) {
  main().catch(() => {
    console.error("Isolated Staging inbox fixture preflight or transaction failed.");
    process.exitCode = 1;
  });
}
