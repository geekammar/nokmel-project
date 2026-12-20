import { blocksTelegramDuringStagingSimulation } from "../src/shared/staging-conversations";
import { createDatabase } from "../src/db/create-database";
import { expireManualPayments } from "../src/modules/payments";
import { runNotificationScheduler } from "../src/modules/notifications";
import {
  createNotificationTransport,
  createTelegramProvider,
  runTelegramConversationWorker,
} from "../src/modules/channels";

async function main() {
  if (blocksTelegramDuringStagingSimulation() || process.env.NOTIFICATION_SCHEDULER_APPROVED !== "true") {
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
    const provider = createTelegramProvider();
    const transport = createNotificationTransport(connection.db, {
      provider,
      appOrigin,
    });
    const [notifications, relay] = await Promise.allSettled([
      runNotificationScheduler(connection.db, {
        transport,
        runExpiry: (input) => expireManualPayments(connection.db, input),
        owner: `cli-${process.pid}`,
      }),
      runTelegramConversationWorker(connection.db, provider),
    ]);
    if (notifications.status === "rejected") throw notifications.reason;
    const conversations = relay.status === "fulfilled" ? relay.value : { errors: 1 };
    console.log(JSON.stringify(conversations ? { ...notifications.value, conversations } : notifications.value));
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
