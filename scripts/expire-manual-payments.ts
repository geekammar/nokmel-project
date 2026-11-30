import { createDatabase } from "../src/db/create-database";
import { expireManualPayments } from "../src/modules/payments";

const url = process.env.DATABASE_URL;
if (!url) {
  process.stderr.write("DATABASE_URL is required.\n");
  process.exitCode = 1;
} else {
  const connection = createDatabase(url);
  expireManualPayments(connection.db, {
    now: new Date(),
    limit: process.env.PAYMENT_EXPIRY_LIMIT,
  })
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result)}\n`);
    })
    .catch((error: unknown) => {
      process.stderr.write(
        `${error instanceof Error ? error.message : "payment expiry failed"}\n`,
      );
      process.exitCode = 1;
    })
    .finally(async () => {
      await connection.close();
    });
}
