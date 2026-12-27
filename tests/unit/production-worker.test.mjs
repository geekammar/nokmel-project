import { afterEach, expect, test, vi } from "vitest";
import worker from "../../telegram-ingress/production-worker.mjs";
const env = {APP_ORIGIN:"https://app.example.test",TELEGRAM_WEBHOOK_ORIGIN:"https://telegram.example.test",NOKMEL_PRODUCTION_EDGE_SECRET:"P".repeat(43)};
const path = "/api/channels/managed/telegram/storefront/webhook";
const hook = (ip, body = '{"update_id":0}', origin = env.TELEGRAM_WEBHOOK_ORIGIN) => new Request(origin + path,{method:"POST",headers:{"cf-connecting-ip":ip,"content-type":"application/json","x-telegram-bot-api-secret-token":"T".repeat(43),"x-nokmel-production-edge":"X".repeat(43)},body});
afterEach(()=>vi.unstubAllGlobals());
test("rejects foreign IP, host, oversized requests; forwards only a fixed secret", async()=>{
  const forward=vi.fn(async()=>new Response(null,{status:200}));vi.stubGlobal("fetch",forward);
  expect((await worker.fetch(hook("8.8.8.8"),env)).status).toBe(403);
  expect((await worker.fetch(hook("149.154.160.1","{}",env.APP_ORIGIN),env)).status).toBe(404);
  expect((await worker.fetch(hook("91.108.4.2","x".repeat(65537)),env)).status).toBe(400);
  expect(forward).not.toHaveBeenCalled();
  expect((await worker.fetch(hook("149.154.160.1"),env)).status).toBe(200);
  expect(forward.mock.calls[0][1].headers["x-nokmel-production-edge"]).toBe(env.NOKMEL_PRODUCTION_EDGE_SECRET);
});
test("browser lane overwrites user proof and does not pass Telegram header",async()=>{
  const forward=vi.fn(async()=>new Response("ok"));vi.stubGlobal("fetch",forward);
  const request=new Request(env.APP_ORIGIN+"/ar/app",{headers:{"x-nokmel-production-edge":"fake","x-telegram-bot-api-secret-token":"fake"}});
  expect((await worker.fetch(request,env)).status).toBe(200);
  const forwarded=forward.mock.calls[0][0];
  expect(forwarded.headers.get("x-nokmel-production-edge")).toBe(env.NOKMEL_PRODUCTION_EDGE_SECRET);
  expect(forwarded.headers.has("x-telegram-bot-api-secret-token")).toBe(false);
});
