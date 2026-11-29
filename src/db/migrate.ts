import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

export async function migrateDatabase(url: string, migrationsFolder: string) {
  const endpoint = URL.parse(url);
  if (!endpoint || !endpoint.hostname || !["postgres:", "postgresql:"].includes(endpoint.protocol)) {
    throw new Error("The migration URL must be a PostgreSQL connection URL.");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  const sql = postgres(url, {
    max: 1,
    connect_timeout: 8,
    prepare: false,
    onnotice: () => {},
    ssl: loopback ? false : { rejectUnauthorized: true },
  });
  try {
    await migrate(drizzle(sql), { migrationsFolder });
  } finally {
    await sql.end({ timeout: 5 });
  }
}
