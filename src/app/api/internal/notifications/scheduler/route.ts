import { blocksTelegramDuringStagingSimulation } from "@/shared/staging-conversations";
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { AppError } from "@/modules/identity";
import { expireManualPayments } from "@/modules/payments";
import { runNotificationScheduler } from "@/modules/notifications";
import {
  createNotificationTransport,
  createTelegramProvider,
  runTelegramConversationWorker,
} from "@/modules/channels";

export const dynamic = "force-dynamic";

function secretMatches(header: string | null, expected: string): boolean {
  if (!header) return false;
  const prefix = "Bearer ";
  if (!header.startsWith(prefix)) return false;
  const provided = Buffer.from(header.slice(prefix.length), "utf8");
  const wanted = Buffer.from(expected, "utf8");
  if (provided.length !== wanted.length) return false;
  return timingSafeEqual(provided, wanted);
}

async function run(request: NextRequest) {
  try {
    if (blocksTelegramDuringStagingSimulation() || process.env.NOTIFICATION_SCHEDULER_APPROVED !== "true") {
      throw new AppError("notification_scheduler_disabled", 503);
    }
    const secret = process.env.CRON_SECRET;
    if (!secret || !secretMatches(request.headers.get("authorization"), secret)) {
      throw new AppError("forbidden", 403);
    }
    const db = database();
    const provider = createTelegramProvider();
    const transport = createNotificationTransport(db, {
      provider,
      appOrigin: process.env.APP_ORIGIN ?? "",
    });
    const [notifications, relay] = await Promise.allSettled([
      runNotificationScheduler(db, {
        transport,
        runExpiry: (input) => expireManualPayments(db, input),
        owner: "vercel-cron",
      }),
      runTelegramConversationWorker(db, provider),
    ]);
    if (notifications.status === "rejected") throw notifications.reason;
    const conversations = relay.status === "fulfilled" ? relay.value : { errors: 1 };
    return apiJson(conversations ? { ...notifications.value, conversations } : notifications.value);
  } catch (error) {
    return apiError(error);
  }
}

export async function GET(request: NextRequest) {
  return run(request);
}

export async function POST(request: NextRequest) {
  return run(request);
}
