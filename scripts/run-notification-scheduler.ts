import { createDatabase } from "../src/db/create-database";
import { expireManualPayments } from "../src/modules/payments";
import { runNotificationScheduler } from "../src/modules/notifications";
import {
  createNotificationTransport,
  createTelegramProvider,
} from "../src/modules/channels";

async function main() {
  if (process.env.NOTIFICATION_SCHEDULER_APPROVED !== "true") {
    process.exitCode = 2;
    console.error(
      JSON.stringify({ status: "blocked", reason: "notification_scheduler_not_approved" }),
    );
    return;
  }
  const url = process.env.DATABASE_URL;
  const appOrigin = process.env.APP_ORIGIN;
  if (!url || !appOrigin) {
    process.exitCode = 2;
    console.error(
      JSON.stringify({ status: "blocked", reason: "database_or_origin_not_configured" }),
    );
    return;
  }
  const connection = createDatabase(url);
  try {
    const transport = createNotificationTransport(connection.db, {
      provider: createTelegramProvider(),
      appOrigin,
    });
    const result = await runNotificationScheduler(connection.db, {
      transport,
      runExpiry: (input) => expireManualPayments(connection.db, input),
      owner: `cli-${process.pid}`,
    });
    console.log(JSON.stringify(result));
  } finally {
    await connection.close();
  }
}

main().catch((error) => {
  const code =
    error && typeof error === "object" && "code" in error
      ? String((error as { code?: unknown }).code)
      : "internal";
  console.error(JSON.stringify({ status: "failed", error: code }));
  process.exitCode = 1;
});
