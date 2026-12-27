import { timingSafeEqual } from "node:crypto";
import { isDiscoveryProductionService } from "@/shared/staging-discovery";

export const PRODUCTION_EDGE_HEADER = "x-nokmel-production-edge";
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const telegramPath = new RegExp(`^/api/channels/(?:(?:notification/)?telegram/${uuid}|managed/telegram/(?:storefront|merchant))/webhook$`);

export function requiresProductionEdge(): boolean {
  return process.env.NODE_ENV === "production" &&
    (process.env.NOKMEL_DEPLOYMENT_ENV === "production" ||
      process.env.NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID !== undefined);
}

function exactOrigin(value: string | undefined): URL | null {
  try {
    const parsed = new URL(value ?? "");
    return parsed.protocol === "https:" && parsed.origin === value ? parsed : null;
  } catch { return null; }
}

export function productionEdgeAllowed(input: { pathname: string; search: string; method: string; headers: Headers }): boolean {
  if (!requiresProductionEdge()) return false;
  if (input.pathname === "/api/healthz" && input.method === "GET" && !input.search) return true;
  if (!isDiscoveryProductionService()) return false;
  const app = exactOrigin(process.env.APP_ORIGIN);
  const telegram = exactOrigin(process.env.TELEGRAM_WEBHOOK_ORIGIN);
  const secret = process.env.NOKMEL_PRODUCTION_EDGE_SECRET;
  const supplied = input.headers.get(PRODUCTION_EDGE_HEADER);
  if (!app || !telegram || app.origin === telegram.origin ||
      !secret || !/^[A-Za-z0-9_-]{43,86}$/.test(secret) ||
      !supplied || !/^[A-Za-z0-9_-]{43,86}$/.test(supplied) || supplied.length !== secret.length ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) return false;
  const webhook = telegramPath.test(input.pathname);
  const expected = webhook ? telegram : app;
  if (input.headers.get("host") !== expected.host ||
      (input.headers.has("x-forwarded-host") && input.headers.get("x-forwarded-host") !== expected.host) ||
      input.headers.get("x-forwarded-proto") !== "https") return false;
  if (!webhook) return true;
  const botSecret = input.headers.get("x-telegram-bot-api-secret-token");
  return input.method === "POST" && !input.search &&
    !!botSecret && /^[A-Za-z0-9_-]{32,256}$/.test(botSecret) && botSecret !== secret;
}
