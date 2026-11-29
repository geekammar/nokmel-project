import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export function createDatabase(url: string) {
  const endpoint = URL.parse(url);
  if (!endpoint || !endpoint.hostname || !["postgres:", "postgresql:"].includes(endpoint.protocol)) {
    throw new Error("DATABASE_URL must be a PostgreSQL connection URL.");
  }

  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  const local = process.env.NODE_ENV !== "production" && loopback;
  const sql = postgres(url, {
    max: 3,
    connect_timeout: 8,
    idle_timeout: 20,
    prepare: false,
    ssl: local ? false : { rejectUnauthorized: true },
  });

  return { db: drizzle(sql, { schema }), close: () => sql.end({ timeout: 5 }) };
}
