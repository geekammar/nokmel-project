import { createDatabase } from "../src/db/create-database";
import { approvedStageFixtureConfig, seedSyntheticStageFixture, StageFixtureError } from "./staging-synthetic-fixture";

async function main() {
  const args = process.argv.slice(2);
  if (new Set(args).size !== args.length || args.some(arg => !["--apply", "--cod", "--wallet-review"].includes(arg)) ||
      (args.includes("--cod") && args.includes("--wallet-review"))) throw new StageFixtureError("Supported options: --apply, --cod or --wallet-review.");
  const { connection: url, ...fixture } = approvedStageFixtureConfig(process.env);
  const connection = createDatabase(url);
  try {
    const phase = args.includes("--cod") ? "cod" : args.includes("--wallet-review") ? "wallet" : "inbox";
    const result = await seedSyntheticStageFixture(connection.db, {
      ...fixture, apply: args.includes("--apply"), phase,
    });
    console.log(JSON.stringify(result));
  } finally {
    await connection.close();
  }
}

main().catch(error => {
  // Never log the driver error, raw rows, SQL, or connection string.
  const message = error instanceof StageFixtureError ? error.message : "Fixture preflight or transaction failed.";
  console.error(message);
  process.exitCode = 1;
});
