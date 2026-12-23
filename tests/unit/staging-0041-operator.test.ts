import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { parseSource, reviewed, targetPin, validate0041Transport } from "../../scripts/ops/staging-0041/run.mjs";

// Byte-exact reviewed 0041 SQL (migration file of the approved PR #196 head
// 32d8a85e9abb40fc3efcc5d8e9d804647c87e7ea), base64-encoded so the test pins
// the exact bytes instead of a re-typed copy.
const reviewed0041SqlBase64 =
  "Q1JFQVRFIFRBQkxFICJtYW5hZ2VkX2JvdF9lbnJvbGxtZW50cyIgKAoJInN0b3JlX2lkIiB1dWlkIFBSSU1BUlkgS0VZIE5PVCBOVUxMIFJFRkVSRU5DRVMgInN0b3JlcyIoImlkIikgT04gREVMRVRFIENBU0NBREUsCgkib3duZXJfaWQiIHV1aWQgTk9UIE5VTEwgUkVGRVJFTkNFUyAidXNlcnMiKCJpZCIpIE9OIERFTEVURSBSRVNUUklDVCwKCSJ0ZWxlZ3JhbV91c2VyX2lkIiB0ZXh0LAoJInN0YXR1cyIgdGV4dCBOT1QgTlVMTCwKCSJhcHByb3ZlZF9ieSIgdXVpZCBOT1QgTlVMTCBSRUZFUkVOQ0VTICJ1c2VycyIoImlkIikgT04gREVMRVRFIFJFU1RSSUNULAoJImFwcHJvdmVkX2F0IiB0aW1lc3RhbXB0eiBOT1QgTlVMTCwKCSJyZXZva2VkX2F0IiB0aW1lc3RhbXB0eiwKCSJyZXZpZXdlZF9hdCIgdGltZXN0YW1wdHogTk9UIE5VTEwsCglDT05TVFJBSU5UICJtYW5hZ2VkX2JvdF9lbnJvbGxtZW50c19zdGF0dXMiIENIRUNLICgic3RhdHVzIiBpbiAoJ2FjdGl2ZScsICdyZXZva2VkJykpLAoJQ09OU1RSQUlOVCAibWFuYWdlZF9ib3RfZW5yb2xsbWVudHNfdGVsZWdyYW1faWQiIENIRUNLICgidGVsZWdyYW1fdXNlcl9pZCIgaXMgbnVsbCBvciAidGVsZWdyYW1fdXNlcl9pZCIgQ09MTEFURSBwZ19jYXRhbG9nLiJDIiB+ICdeWzEtOV1bMC05XXswLDE5fSQnKSwKCUNPTlNUUkFJTlQgIm1hbmFnZWRfYm90X2Vucm9sbG1lbnRzX3Jldm9rZWRfc3RhdGUiIENIRUNLICgoInN0YXR1cyIgPSAncmV2b2tlZCcpID0gKCJyZXZva2VkX2F0IiBpcyBub3QgbnVsbCkpCik7Ci0tPiBzdGF0ZW1lbnQtYnJlYWtwb2ludApBTFRFUiBUWVBFICJwdWJsaWMiLiJhZG1pbmlzdHJhdGl2ZV9hdWRpdF9hY3Rpb24iIEFERCBWQUxVRSAnc3RvcmUubWFuYWdlZF9ib3RzLmFwcHJvdmUnOwotLT4gc3RhdGVtZW50LWJyZWFrcG9pbnQKQUxURVIgVFlQRSAicHVibGljIi4iYWRtaW5pc3RyYXRpdmVfYXVkaXRfYWN0aW9uIiBBREQgVkFMVUUgJ3N0b3JlLm1hbmFnZWRfYm90cy5yZXZva2UnOwotLT4gc3RhdGVtZW50LWJyZWFrcG9pbnQKQUxURVIgVFlQRSAicHVibGljIi4iYWRtaW5pc3RyYXRpdmVfYXVkaXRfYWN0aW9uIiBBREQgVkFMVUUgJ3N0b3JlLm1hbmFnZWRfYm90cy5yZXN0b3JlJzsKLS0+IHN0YXRlbWVudC1icmVha3BvaW50Ci0tIFJ1bnRpbWUgZ3JhbnRzIGFyZSBwcm92aXNpb25lZCBzZXBhcmF0ZWx5IGFmdGVyIHJldmlldzsgdGhlIHRhYmxlIGlzIG5vdCBwdWJsaWMuClJFVk9LRSBBTEwgT04gVEFCTEUgIm1hbmFnZWRfYm90X2Vucm9sbG1lbnRzIiBGUk9NIFBVQkxJQzsK";
const reviewed0041Sql = Buffer.from(reviewed0041SqlBase64, "base64");
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const drizzleDir = fileURLToPath(new URL("../../drizzle", import.meta.url));
const reviewed0040Sql = readFileSync(`${drizzleDir}/0040_scoped_channel_buyers.sql`);

describe("reviewed 0041 pins", () => {
  test("pins the exact reviewed candidate metadata and CI evidence", () => {
    expect(reviewed.head).toMatch(/^[a-f0-9]{40}$/);
    expect(reviewed.tree).toMatch(/^[a-f0-9]{40}$/);
    expect(reviewed.head).toBe("32d8a85e9abb40fc3efcc5d8e9d804647c87e7ea");
    expect(reviewed.ciRun).toBe("51255456235");
    expect(reviewed.ciWorkflowId).toBe(434929661);
    expect(reviewed.priorTag).toBe("0040_scoped_channel_buyers");
    expect(reviewed.priorWhen).toBe(1797792010000);
    expect(reviewed.newTag).toBe("0041_managed_bot_enrollment");
    expect(reviewed.newWhen).toBe(1797960000000);
    expect([reviewed.journal, reviewed.priorHash, reviewed.newHash].every(h => /^[a-f0-9]{64}$/.test(h))).toBe(true);
  });

  test("pins the reviewed 0041 SQL bytes exactly", () => {
    expect(sha256(reviewed0041Sql)).toBe(reviewed.newHash);
    const statements = reviewed0041Sql.toString("utf8").split("--> statement-breakpoint").map(s => s.trim());
    expect(statements).toHaveLength(5);
    expect(statements[0]).toContain('CREATE TABLE "managed_bot_enrollments"');
    expect(statements.every(s => !s.includes("GRANT"))).toBe(true);
    expect(statements[4]).toContain('REVOKE ALL ON TABLE "managed_bot_enrollments" FROM PUBLIC');
    expect(statements.slice(1, 4).map(s => s.replace(/\s+/g, " ").trim())).toEqual([
      'ALTER TYPE "public"."administrative_audit_action" ADD VALUE \'store.managed_bots.approve\';',
      'ALTER TYPE "public"."administrative_audit_action" ADD VALUE \'store.managed_bots.revoke\';',
      'ALTER TYPE "public"."administrative_audit_action" ADD VALUE \'store.managed_bots.restore\';',
    ]);
  });

  test("pins the reviewed 0040 SQL bytes against the live checkout", () => {
    expect(sha256(reviewed0040Sql)).toBe(reviewed.priorHash);
  });

  test("pins the same reviewed isolated endpoint identity as the inbox/Afnan operators", () => {
    expect(targetPin.database).toBe("nokmel_staging_clean");
    expect(targetPin.migrator).toBe("nokmel_migrator");
    expect(targetPin.runtime).toBe("nokmel_render_staging");
    expect(targetPin.endpointFingerprint)
      .toBe("ef49c48c60c81315fdb67a5e52c712db16c68727b4cbc31c30c75096c547abb4");
  });
});

describe("parseSource journal and SQL fingerprint checks", () => {
  const syntheticEntries = () => Array.from({ length: 40 }, (_, i) => ({
    idx: i,
    tag: String(i).padStart(4, "0") + "_synthetic_a" + i,
    when: 1_000_000_000 + i * 1000,
    breakpoints: true,
  }));
  const readFor = (entries: Array<{ idx: number; tag: string; when: number; breakpoints: boolean }>,
    sql41: Buffer = reviewed0041Sql, sql40: Buffer = reviewed0040Sql) => {
    const journal = Buffer.from(JSON.stringify({ entries }));
    return (path: string) => {
      if (path === "meta/_journal.json") return journal;
      const idx = Number(path.slice(0, 4));
      if (idx === 40) return sql40;
      if (idx === 41) return sql41;
      return Buffer.from("-- synthetic\n");
    };
  };

  test("accepts a well-formed journal whose 0040/0041 entries match the pins", () => {
    const entries = [...syntheticEntries(),
      { idx: 40, tag: reviewed.priorTag, when: reviewed.priorWhen, breakpoints: true },
      { idx: 41, tag: reviewed.newTag, when: reviewed.newWhen, breakpoints: true }];
    const source = parseSource(readFor(entries), sha256(Buffer.from(JSON.stringify({ entries }))));
    expect(source.expected).toHaveLength(42);
    expect(source.expected[40]).toEqual({ hash: reviewed.priorHash, created_at: String(reviewed.priorWhen) });
    expect(source.expected[41]).toEqual({ hash: reviewed.newHash, created_at: String(reviewed.newWhen) });
  });

  test("rejects a journal whose bytes do not match the pin", () => {
    const entries = [...syntheticEntries(),
      { idx: 40, tag: reviewed.priorTag, when: reviewed.priorWhen, breakpoints: true },
      { idx: 41, tag: reviewed.newTag, when: reviewed.newWhen, breakpoints: true }];
    expect(() => parseSource(readFor(entries), "0".repeat(64))).toThrow("journal fingerprint");
  });

  test("rejects wrong journal shapes", () => {
    const good = [...syntheticEntries(),
      { idx: 40, tag: reviewed.priorTag, when: reviewed.priorWhen, breakpoints: true },
      { idx: 41, tag: reviewed.newTag, when: reviewed.newWhen, breakpoints: true }];
    const pinned = (entries: typeof good) =>
      () => parseSource(readFor(entries), sha256(Buffer.from(JSON.stringify({ entries }))));
    expect(pinned(good.slice(0, 41))).toThrow("journal shape"); // missing idx 41
    expect(pinned([...good.slice(0, 41), { ...good[41], tag: "0041_BAD!" }])).toThrow("journal shape");
    expect(pinned(good.map((e, i) => i === 41 ? { ...e, when: 1 } : e))).toThrow("journal shape"); // non-monotonic
    expect(pinned(good.map((e, i) => i === 5 ? { ...e, breakpoints: false } : e))).toThrow("journal shape");
  });

  test("rejects mismatched 0040/0041 entry fingerprints", () => {
    const base = [...syntheticEntries(),
      { idx: 40, tag: reviewed.priorTag, when: reviewed.priorWhen, breakpoints: true },
      { idx: 41, tag: reviewed.newTag, when: reviewed.newWhen, breakpoints: true }];
    const pinned = (entries: typeof base) =>
      () => parseSource(readFor(entries), sha256(Buffer.from(JSON.stringify({ entries }))));
    expect(pinned(base.map((e, i) => i === 40 ? { ...e, when: e.when + 1 } : e))).toThrow("SQL fingerprint");
    expect(pinned(base.map((e, i) => i === 41 ? { ...e, tag: "0041_other_change" } : e))).toThrow("SQL fingerprint");
    // A structurally-valid 0041 body whose bytes differ must be rejected
    // through the entry hash pin.
    const tampered = reviewed0041Sql.toString("utf8").replace('"telegram_user_id" text', '"telegram_user_id" bigint');
    expect(() => parseSource(readFor(base, Buffer.from(tampered), reviewed0040Sql),
      sha256(Buffer.from(JSON.stringify({ entries: base }))))).toThrow("SQL fingerprint");
    // A different 0040 SQL body is rejected through the prior-entry pin.
    expect(() => parseSource(readFor(base, reviewed0041Sql, Buffer.from("-- tampered 0040\n")),
      sha256(Buffer.from(JSON.stringify({ entries: base }))))).toThrow("SQL fingerprint");
  });

  test("rejects SQL boundary violations in the 0041 file", () => {
    const entries = [...syntheticEntries(),
      { idx: 40, tag: reviewed.priorTag, when: reviewed.priorWhen, breakpoints: true },
      { idx: 41, tag: reviewed.newTag, when: reviewed.newWhen, breakpoints: true }];
    const journal = Buffer.from(JSON.stringify({ entries }));
    const withSql = (sql: string) => parseSource(path => {
      if (path === "meta/_journal.json") return journal;
      if (path.startsWith("0041")) return Buffer.from(sql);
      return reviewed0040Sql;
    }, sha256(journal));
    expect(() => withSql(reviewed0041Sql.toString("utf8").replace("--> statement-breakpoint", "-- x"))).toThrow("SQL boundaries");
    expect(() => withSql("GRANT SELECT ON TABLE public.managed_bot_enrollments TO x;" +
      reviewed0041Sql.toString("utf8"))).toThrow("SQL boundaries");
    expect(() => withSql("ALTER TABLE x ADD COLUMN y int;\n" +
      reviewed0041Sql.toString("utf8"))).toThrow("SQL boundaries");
  });
});

describe("validate0041Transport", () => {
  const host = "ep-cool-feather-59248255.c-1234.us-east-1.aws.neon.tech";
  const url = (over: Partial<{ host: string; path: string; user: string; password: string; query: string; hash: string }>) =>
    `postgresql://${over.user ?? "nokmel_migrator"}:${over.password ?? "secret"}@${over.host ?? host}` +
    `${over.path ?? "/nokmel_staging_clean"}${over.hash ?? ""}` +
    `${over.query !== undefined ? "?" + over.query : "?sslmode=require&channel_binding=require"}`;

  test("rejects pooler and non-endpoint hosts", () => {
    expect(() => validate0041Transport(url({ host: "ep-x-pooler.c-1.abc.aws.neon.tech" }), "ep-x-pooler.c-1.abc.aws.neon.tech")).toThrow();
    expect(() => validate0041Transport(url({ host: "br-noisy-rice-bd4ou915.us-east-1.aws.neon.tech" }), "br-noisy-rice-bd4ou915.us-east-1.aws.neon.tech")).toThrow();
    expect(() => validate0041Transport(url({ host: "example.com" }), "example.com")).toThrow();
  });

  test("rejects any well-shaped host that does not match the reviewed fingerprint", () => {
    // No synthetic host can pass the endpoint pin; this documents that the
    // pin (not just the shape) gates the target. Only the owner-configured
    // real host passes, proven live at apply time.
    expect(() => validate0041Transport(url({}), host)).toThrow("unreviewed Stage target");
  });

  test("rejects wrong database, role, credentials and URI options", () => {
    const good = url({});
    expect(() => validate0041Transport(good.replace("/nokmel_staging_clean", "/nokmel_staging"), host)).toThrow("unapproved Stage URI options");
    expect(() => validate0041Transport(good.replace("nokmel_migrator", "nokmel_runtime"), host)).toThrow("unapproved Stage URI options");
    expect(() => validate0041Transport(good.replace(":secret@", "@"), host)).toThrow("unapproved Stage URI options");
    expect(() => validate0041Transport(good.replace("sslmode=require", "sslmode=disable"), host)).toThrow("unapproved Stage URI options");
    expect(() => validate0041Transport(good.replace("channel_binding=require", "channel_binding=disable"), host)).toThrow("unapproved Stage URI options");
    expect(() => validate0041Transport(good + "&extra=1", host)).toThrow("unapproved Stage URI options");
    expect(() => validate0041Transport(good + "#frag", host)).toThrow("unapproved Stage URI options");
    expect(() => validate0041Transport(good.replace("channel_binding=require", "sslmode=verify-full"), host)).toThrow("unapproved Stage URI options");
  });
});
