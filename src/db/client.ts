import "server-only";
import { createDatabase } from "./create-database";

export { createDatabase } from "./create-database";

let connection: ReturnType<typeof createDatabase> | undefined;

export function database() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required for database operations.");
  connection ??= createDatabase(url);
  return connection.db;
}

export async function closeDatabase() {
  if (!connection) return;
  await connection.close();
  connection = undefined;
}
