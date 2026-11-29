import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { createDatabase } from "../../src/db/client";

vi.mock("server-only", () => ({}));

test("the runtime adapter commits and rolls back atomically", async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is required.");
  const endpoint = new URL(url);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname)) {
    throw new Error("Database tests require a disposable loopback PostgreSQL server.");
  }
  const connection = createDatabase(url);
  const { db } = connection;
  const table = sql.identifier("p00_" + randomUUID().replaceAll("-", ""));
  try {
    await db.execute(sql`create table ${table} (id integer primary key)`);
    await db.transaction(async (tx) => {
      await tx.execute(sql`insert into ${table} values (1)`);
    });
    await expect(db.transaction(async (tx) => {
      await tx.execute(sql`insert into ${table} values (2)`);
      await tx.execute(sql`insert into ${table} values (3)`);
      throw new Error("rollback probe");
    })).rejects.toThrow("rollback probe");
    const rows = await db.execute(sql`select id from ${table} order by id`);
    expect(Array.from(rows)).toEqual([{ id: 1 }]);
  } finally {
    try {
      await db.execute(sql`drop table if exists ${table}`);
    } finally {
      await connection.close();
    }
  }
});
