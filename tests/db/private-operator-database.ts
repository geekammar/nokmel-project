import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { migrateDatabase } from "../../src/db/migrate";
import { testDatabaseUrl, type DisposableDatabase } from "./support";

export const operatorJob = process.env.CI === "true" && process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_JOB === "postgres";

// The operator's exact DB name and cluster-wide ACL checks cannot be simulated on a
// shared server. Create one owned PG18 server for this test only with the CI-cached image.
export async function privateOperatorDatabase(
  through0042?: string,
): Promise<DisposableDatabase> {
  if (!operatorJob || testDatabaseUrl() !== "postgresql://nokmel_ci:nokmel_ci@127.0.0.1:5432/nokmel_ci")
    throw new Error("private operator fixture outside Foundation CI");
  const dir = mkdtempSync(join(tmpdir(), "nk-cod-business-"));
  const label = randomUUID(), password = randomUUID(), name = "nokmel_staging_clean";
  const bootstrap = through0042 ? "fixture_admin" : "nokmel_migrator";
  const bootstrapPassword = through0042 ? randomUUID() : password;
  const docker = (...args: string[]) => {
    const r = spawnSync("docker", ["--host", "unix:///var/run/docker.sock", ...args], {
      encoding: "utf8", timeout: 20_000, env: { NODE_ENV:"test", PATH:process.env.PATH ?? "/usr/bin:/bin", HOME:dir, LC_ALL:"C" },
    });
    if (r.error || r.status !== 0) throw new Error("private operator PG18 fixture command failed");
    return r.stdout.trim();
  };
  let id = "";
  const drop = async () => {
    try {
      if (id) {
        if (docker("inspect", "--format", '{{index .Config.Labels "nokmel.cod-business"}}', id) !== label)
          throw new Error("fixture identity changed");
        docker("rm", "--force", "--volumes", id);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  try {
    const created = docker("create", "--pull=never", "--label", "nokmel.cod-business=" + label,
      "--publish", "127.0.0.1::5432", "--env", "POSTGRES_DB=postgres",
      "--env", "POSTGRES_USER=" + bootstrap, "--env", "POSTGRES_PASSWORD=" + bootstrapPassword, "postgres:18");
    if (!/^[0-9a-f]{64}$/.test(created)) throw new Error("invalid fixture id");
    id = created;
    docker("start", id);
    let ready = false;
    for (let i = 0; i < 100; i++) {
      try { docker("exec", id, "pg_isready", "-h", "127.0.0.1", "-U", bootstrap, "-d", "postgres"); ready = true; break; }
      catch { await delay(200); }
    }
    const port = /^127\.0\.0\.1:([1-9][0-9]*)$/.exec(docker("port", id, "5432/tcp"))?.[1];
    if (!ready || !port) throw new Error("private fixture not ready on loopback");
    const sql = (statement: string) =>
      docker("exec", id, "psql", "-Xq", "-v", "ON_ERROR_STOP=1", "-U", bootstrap, "-d", "postgres", "-c", statement);
    if (through0042) {
      // Both are fixture-only login roles. The migration session is never the bootstrap superuser.
      sql("CREATE ROLE nokmel_migrator LOGIN NOSUPERUSER PASSWORD '" + password + "'");
      sql("CREATE ROLE nokmel_render_staging LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS");
    }
    sql("CREATE DATABASE nokmel_staging_clean OWNER nokmel_migrator OID 311296");
    const url = "postgresql://nokmel_migrator:" + password + "@127.0.0.1:" + port + "/" + name;
    await migrateDatabase(url, through0042 ?? fileURLToPath(new URL("../../drizzle", import.meta.url)));
    return { name, url, drop };
  } catch (error) { await drop(); throw error; }
}

