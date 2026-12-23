import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { operate0041, reviewed, type Begin, type Query, type Target } from "../../scripts/ops/staging-0041/run.mjs";
import { createDisposableDatabase, type DisposableDatabase } from "./support";

// Byte-exact reviewed 0041 SQL of the approved PR #196 head, base64-pinned.
const reviewed0041Sql = Buffer.from(
  "Q1JFQVRFIFRBQkxFICJtYW5hZ2VkX2JvdF9lbnJvbGxtZW50cyIgKAoJInN0b3JlX2lkIiB1dWlkIFBSSU1BUlkgS0VZIE5PVCBOVUxMIFJFRkVSRU5DRVMgInN0b3JlcyIoImlkIikgT04gREVMRVRFIENBU0NBREUsCgkib3duZXJfaWQiIHV1aWQgTk9UIE5VTEwgUkVGRVJFTkNFUyAidXNlcnMiKCJpZCIpIE9OIERFTEVURSBSRVNUUklDVCwKCSJ0ZWxlZ3JhbV91c2VyX2lkIiB0ZXh0LAoJInN0YXR1cyIgdGV4dCBOT1QgTlVMTCwKCSJhcHByb3ZlZF9ieSIgdXVpZCBOT1QgTlVMTCBSRUZFUkVOQ0VTICJ1c2VycyIoImlkIikgT04gREVMRVRFIFJFU1RSSUNULAoJImFwcHJvdmVkX2F0IiB0aW1lc3RhbXB0eiBOT1QgTlVMTCwKCSJyZXZva2VkX2F0IiB0aW1lc3RhbXB0eiwKCSJyZXZpZXdlZF9hdCIgdGltZXN0YW1wdHogTk9UIE5VTEwsCglDT05TVFJBSU5UICJtYW5hZ2VkX2JvdF9lbnJvbGxtZW50c19zdGF0dXMiIENIRUNLICgic3RhdHVzIiBpbiAoJ2FjdGl2ZScsICdyZXZva2VkJykpLAoJQ09OU1RSQUlOVCAibWFuYWdlZF9ib3RfZW5yb2xsbWVudHNfdGVsZWdyYW1faWQiIENIRUNLICgidGVsZWdyYW1fdXNlcl9pZCIgaXMgbnVsbCBvciAidGVsZWdyYW1fdXNlcl9pZCIgQ09MTEFURSBwZ19jYXRhbG9nLiJDIiB+ICdeWzEtOV1bMC05XXswLDE5fSQnKSwKCUNPTlNUUkFJTlQgIm1hbmFnZWRfYm90X2Vucm9sbG1lbnRzX3Jldm9rZWRfc3RhdGUiIENIRUNLICgoInN0YXR1cyIgPSAncmV2b2tlZCcpID0gKCJyZXZva2VkX2F0IiBpcyBub3QgbnVsbCkpCik7Ci0tPiBzdGF0ZW1lbnQtYnJlYWtwb2ludApBTFRFUiBUWVBFICJwdWJsaWMiLiJhZG1pbmlzdHJhdGl2ZV9hdWRpdF9hY3Rpb24iIEFERCBWQUxVRSAnc3RvcmUubWFuYWdlZF9ib3RzLmFwcHJvdmUnOwotLT4gc3RhdGVtZW50LWJyZWFrcG9pbnQKQUxURVIgVFlQRSAicHVibGljIi4iYWRtaW5pc3RyYXRpdmVfYXVkaXRfYWN0aW9uIiBBREQgVkFMVUUgJ3N0b3JlLm1hbmFnZWRfYm90cy5yZXZva2UnOwotLT4gc3RhdGVtZW50LWJyZWFrcG9pbnQKQUxURVIgVFlQRSAicHVibGljIi4iYWRtaW5pc3RyYXRpdmVfYXVkaXRfYWN0aW9uIiBBREQgVkFMVUUgJ3N0b3JlLm1hbmFnZWRfYm90cy5yZXN0b3JlJzsKLS0+IHN0YXRlbWVudC1icmVha3BvaW50Ci0tIFJ1bnRpbWUgZ3JhbnRzIGFyZSBwcm92aXNpb25lZCBzZXBhcmF0ZWx5IGFmdGVyIHJldmlldzsgdGhlIHRhYmxlIGlzIG5vdCBwdWJsaWMuClJFVk9LRSBBTEwgT04gVEFCTEUgIm1hbmFnZWRfYm90X2Vucm9sbG1lbnRzIiBGUk9NIFBVQkxJQzsK",
  "base64",
);
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const drizzleDir = fileURLToPath(new URL("../../drizzle", import.meta.url));

type Row = Record<string, unknown>;

function beginFor(db: postgres.Sql, migration: (q: Query) => Promise<void>): Begin {
  return (write, op) =>
    db.begin(write ? "read write" : "read only", async tx => {
      const q: Query = async (text, args = []) => await tx.unsafe(text, args as never) as unknown as Row[];
      await q("SET LOCAL statement_timeout = '12000ms'");
      await q("SET LOCAL lock_timeout = '5000ms'");
      await q("SET LOCAL search_path TO pg_catalog, pg_temp");
      return op(q, () => migration(q));
    }) as never;
}

async function setup(hint: string) {
  const journal = JSON.parse(readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8")) as {
    entries: { idx: number; tag: string; when: number }[];
  };
  // Freeze the disposable database at 0040; the operator under test must apply 0041.
  const prefix = journal.entries.filter(e => e.idx <= 40);
  expect(prefix.map(e => e.idx)).toEqual(Array.from({ length: 41 }, (_, i) => i));
  const legacy = await mkdtemp(join(tmpdir(), "nokmel-0041-prestate-"));
  let disposable: DisposableDatabase;
  try {
    await mkdir(join(legacy, "meta"));
    await writeFile(join(legacy, "meta/_journal.json"), JSON.stringify({ ...journal, entries: prefix }));
    await Promise.all(prefix.map(e => copyFile(join(drizzleDir, e.tag + ".sql"), join(legacy, e.tag + ".sql"))));
    disposable = await createDisposableDatabase(hint, legacy);
  } finally {
    await rm(legacy, { recursive: true, force: true });
  }
  const db = postgres(disposable.url, { max: 1, ssl: false, prepare: false, onnotice: () => {} });
  const runtime = `nokmel_test_runtime_${disposable.name.slice(-8)}`;
  await db.unsafe(`CREATE ROLE "${runtime}" LOGIN`);
  await db.unsafe(`GRANT SELECT ON TABLE public.memberships, public.channel_buyers, public.stores TO "${runtime}"`);
  const expected = [
    ...prefix.map(e => ({ hash: sha256(readFileSync(`${drizzleDir}/${e.tag}.sql`)), created_at: String(e.when) })),
    { hash: sha256(reviewed0041Sql), created_at: String(reviewed.newWhen) },
  ];
  // The ops checkout must pin the same 0040 bytes as the reviewed head.
  expect(expected[40].hash).toBe(reviewed.priorHash);
  expect(expected[40].created_at).toBe(String(reviewed.priorWhen));
  expect(expected[41].hash).toBe(reviewed.newHash);
  const target: Target = { host: "127.0.0.1", database: disposable.name, migrator: "nokmel_ci", runtime };
  const source = { expected };
  const applyMigration = async (q: Query) => {
    for (const statement of reviewed0041Sql.toString("utf8").split("--> statement-breakpoint")) {
      const trimmed = statement.trim();
      if (trimmed) await q(trimmed);
    }
    await q("INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
      [sha256(reviewed0041Sql), 1797960000000n]);
  };
  return { disposable, db, target, source, applyMigration };
}

async function dispose(disposable: DisposableDatabase, db: postgres.Sql) {
  await db?.end();
  await disposable?.drop();
}

describe("staging-0041 protected operator against a disposable PostgreSQL", () => {
  let main: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    main = await setup("staging_0041_operator");
  });
  afterAll(async () => {
    if (main) await dispose(main.disposable, main.db);
  });

  test("inspect on the exact pre-state reports 0041-absent and leaves no trace", async () => {
    const phase = await operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect");
    expect(phase).toBe("0041-absent");
    const [table] = await main.db`select to_regclass('public.managed_bot_enrollments') as name`;
    expect(table.name).toBeNull();
    const [ledger] = await main.db`select count(*)::int as n from drizzle.__drizzle_migrations`;
    expect(ledger.n).toBe(41);
  });

  test("apply reaches 0041-ready with the exact reviewed table and grant contract", async () => {
    const phase = await operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "apply");
    expect(phase).toBe("0041-ready");
    const [ledger] = await main.db`select count(*)::int as n from drizzle.__drizzle_migrations`;
    expect(ledger.n).toBe(42);
    const [table] = await main.db`select pg_get_userbyid(c.relowner) as owner, c.relkind as kind
      from pg_class c where c.oid = 'public.managed_bot_enrollments'::regclass`;
    expect(table).toEqual({ owner: "nokmel_ci", kind: "r" });
    const [labels] = await main.db`select array(select e.enumlabel::text from pg_enum e
      where e.enumtypid='public.administrative_audit_action'::regtype order by e.enumsortorder) as labels`;
    for (const label of ["store.managed_bots.approve", "store.managed_bots.revoke", "store.managed_bots.restore"]) {
      expect(labels.labels).toContain(label);
    }
    const rights = await main.db`select
      has_table_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, 'SELECT') as sel,
      has_table_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, 'INSERT') as ins,
      has_table_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, 'UPDATE') as upd,
      has_table_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, 'DELETE') as del,
      has_table_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, 'TRUNCATE') as trunc,
      has_table_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, 'REFERENCES') as refs,
      has_table_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, 'TRIGGER') as trig,
      has_table_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, 'SELECT WITH GRANT OPTION') as sel_opt,
      has_table_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, 'UPDATE WITH GRANT OPTION') as upd_opt`;
    expect(rights[0]).toEqual({
      // UPDATE is column-scoped only, so the table-level UPDATE privilege
      // stays false; the per-column proof follows below.
      sel: true, ins: true, upd: false, del: false, trunc: false, refs: false, trig: false,
      sel_opt: false, upd_opt: false,
    });
    const columns = await main.db`select a.attname as name,
      has_column_privilege(${main.target.runtime}::name, 'public.managed_bot_enrollments'::regclass, a.attname, 'UPDATE') as upd
      from pg_attribute a where a.attrelid='public.managed_bot_enrollments'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`;
    const upd = Object.fromEntries(columns.map(c => [c.name as string, c.upd]));
    expect(upd).toEqual({
      store_id: false, owner_id: true, telegram_user_id: true, status: true, approved_by: true,
      approved_at: true, revoked_at: true, reviewed_at: true,
    });
    const [publicRows] = await main.db`select count(*)::int as n from pg_class
      cross join lateral aclexplode(coalesce(relacl, acldefault('r', relowner))) a
      where oid='public.managed_bot_enrollments'::regclass and a.grantee = 0`;
    expect(publicRows.n).toBe(0);
  });

  test("re-applying from 0041-ready is a safe idempotent no-op", async () => {
    const phase = await operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "apply");
    expect(phase).toBe("0041-ready");
    const [ledger] = await main.db`select count(*)::int as n from drizzle.__drizzle_migrations`;
    expect(ledger.n).toBe(42);
    const phase2 = await operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect");
    expect(phase2).toBe("0041-ready");
  });

  test("rejects a wrong target database before any write", async () => {
    await expect(operate0041(beginFor(main.db, main.applyMigration),
      { ...main.target, database: "wrong_database_name" }, main.source, "apply"))
      .rejects.toThrow("database identity or privileges");
    const [table] = await main.db`select to_regclass('public.managed_bot_enrollments') as name`;
    expect(table.name).not.toBeNull(); // untouched by the rejected attempt
  });

  test("rejects an unexpected live ledger entry", async () => {
    await main.db`insert into drizzle.__drizzle_migrations (hash, created_at) values ('deadbeef', 1797960000001)`;
    await expect(operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect"))
      .rejects.toThrow("unexpected live ledger");
    await main.db`delete from drizzle.__drizzle_migrations where hash = 'deadbeef'`;
    expect(await operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect")).toBe("0041-ready");
  });

  test("rejects an unauthorized runtime privilege on an unrelated object before any write", async () => {
    await main.db.unsafe(`grant update on table public.memberships to "${main.target.runtime}"`);
    await expect(operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "apply"))
      .rejects.toThrow("database identity or privileges");
    await main.db.unsafe(`revoke update on table public.memberships from "${main.target.runtime}"`);
    expect(await operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect")).toBe("0041-ready");
  });

  test("rejects an unauthorized DELETE right on the enrollment table", async () => {
    await main.db.unsafe(`grant delete on table public.managed_bot_enrollments to "${main.target.runtime}"`);
    await expect(operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect"))
      .rejects.toThrow("table ACL");
    await main.db.unsafe(`revoke delete on table public.managed_bot_enrollments from "${main.target.runtime}"`);
    expect(await operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect")).toBe("0041-ready");
  });

  test("fails closed on an out-of-band partial state (migration applied, grants missing)", async () => {
    await main.db.unsafe(`revoke all privileges on table public.managed_bot_enrollments from "${main.target.runtime}"`);
    expect(await operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect")).toBe("0041-ungranted");
    await expect(operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "apply"))
      .rejects.toThrow("unexpected 0041 start state");
    await main.db.unsafe(`grant select, insert on table public.managed_bot_enrollments to "${main.target.runtime}"`);
    await main.db.unsafe(`grant update (owner_id, telegram_user_id, status, approved_by, approved_at, revoked_at, reviewed_at)
      on table public.managed_bot_enrollments to "${main.target.runtime}"`);
    expect(await operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect")).toBe("0041-ready");
  });

  test("rejects a ledger/table split (partial state)", async () => {
    await main.db`drop table public.managed_bot_enrollments`;
    await expect(operate0041(beginFor(main.db, main.applyMigration), main.target, main.source, "inspect"))
      .rejects.toThrow("unexpected 0041 state");
  });

  test("a mid-migration failure rolls everything back (atomicity)", async () => {
    const atomic = await setup("staging_0041_atomic");
    try {
      const failing = async (q: Query) => {
        await atomic.applyMigration(q);
        throw new Error("injected mid-migration failure");
      };
      await expect(operate0041(beginFor(atomic.db, failing), atomic.target, atomic.source, "apply"))
        .rejects.toThrow("injected mid-migration failure");
      const [table] = await atomic.db`select to_regclass('public.managed_bot_enrollments') as name`;
      expect(table.name).toBeNull();
      const [ledger] = await atomic.db`select count(*)::int as n from drizzle.__drizzle_migrations`;
      expect(ledger.n).toBe(41);
      const [labels] = await atomic.db`select count(*)::int as n from pg_enum e
        where e.enumtypid='public.administrative_audit_action'::regtype and e.enumlabel like 'store.managed_bots.%'`;
      expect(labels.n).toBe(0);
    } finally {
      await dispose(atomic.disposable, atomic.db);
    }
  });
});
