import { fileURLToPath } from "node:url";
import { migrateDatabase } from "../src/db/migrate";

async function main() {
  const url = process.env.DATABASE_MIGRATION_URL;
  if (!url) {
    console.error("DATABASE_MIGRATION_URL is required.");
    process.exitCode = 1;
    return;
  }

  const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
  await migrateDatabase(url, migrationsFolder);
  console.log("Migrations applied.");
}

main().catch(() => {
  console.error("Migration failed.");
  process.exitCode = 1;
});
