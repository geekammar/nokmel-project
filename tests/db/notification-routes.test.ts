import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const state = vi.hoisted(() => ({ db: undefined as unknown as Database }));
vi.mock("@/db/client", () => ({ database: () => state.db }));

import { GET, POST } from "../../src/app/api/internal/notifications/scheduler/route";

const PREVIOUS = {
  approved: process.env.NOTIFICATION_SCHEDULER_APPROVED,
  secret: process.env.CRON_SECRET,
  origin: process.env.APP_ORIGIN,
  key: process.env.CHANNEL_SECRET_KEY,
};

let disposable: DisposableDatabase;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("notification_routes");
  const connection = openDatabase(disposable.url);
  state.db = connection.db;
  close = connection.close;
  process.env.CHANNEL_SECRET_KEY = Buffer.alloc(32, 9).toString("base64");
  process.env.APP_ORIGIN = "https://nokmel.test";
  process.env.NOTIFICATION_SCHEDULER_APPROVED = "true";
  process.env.CRON_SECRET = "local-cron-secret";
});

afterAll(async () => {
  await close();
  await disposable.drop();
  for (const [key, value] of Object.entries(PREVIOUS)) {
    const envKey = {
      approved: "NOTIFICATION_SCHEDULER_APPROVED",
      secret: "CRON_SECRET",
      origin: "APP_ORIGIN",
      key: "CHANNEL_SECRET_KEY",
    }[key]!;
    if (value === undefined) delete process.env[envKey];
    else process.env[envKey] = value;
  }
});

beforeEach(async () => {
  await truncateIdentityTables(state.db);
  process.env.NOTIFICATION_SCHEDULER_APPROVED = "true";
  process.env.CRON_SECRET = "local-cron-secret";
});

function request(authorization?: string): NextRequest {
  return new NextRequest("http://localhost/api/internal/notifications/scheduler", {
    headers: authorization ? { authorization } : {},
  });
}

test("scheduler route rejects a missing or wrong bearer secret", async () => {
  const missing = await GET(request());
  expect(missing.status).toBe(403);
  expect((await missing.json()).error.code).toBe("forbidden");
  const wrong = await POST(request("Bearer wrong-secret"));
  expect(wrong.status).toBe(403);
  expect((await wrong.json()).error.code).toBe("forbidden");
});

test("scheduler route requires explicit approval and runs dispatch plus expiry", async () => {
  process.env.NOTIFICATION_SCHEDULER_APPROVED = "false";
  const disabled = await GET(request("Bearer local-cron-secret"));
  expect(disabled.status).toBe(503);
  expect((await disabled.json()).error.code).toBe("notification_scheduler_disabled");

  process.env.NOTIFICATION_SCHEDULER_APPROVED = "true";
  const enabled = await GET(request("Bearer local-cron-secret"));
  expect(enabled.status).toBe(200);
  const body = await enabled.json();
  expect(body.status).toBe("completed");
  expect(body.dispatch.eventsExamined).toBe(0);
  expect(body.expiry.expired).toBe(0);
});
