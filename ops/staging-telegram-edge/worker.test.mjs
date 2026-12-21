import test from "node:test";
import assert from "node:assert/strict";
import {makeHandler} from "./worker.mjs";

const HOST = "pilot.example.invalid";
const TARGET = "https://isolated-pilot-fixture.onrender.com";
const WEB = "/api/channels/telegram/12345678-1234-4234-a234-123456789abc/webhook";
const NOT = "/api/channels/notification/telegram/22345678-1234-4234-a234-123456789abc/webhook";
const FAKE_EDGE = "A".repeat(43);
const config = {EDGE_HOST: HOST, RENDER_STAGING_ORIGIN: TARGET, NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: FAKE_EDGE};
function request({path: p = WEB, method = "POST", headers = {}, body = '{"update_id":1}', host = HOST} = {}) {
  const h = new Headers({"cf-connecting-ip": "149.154.160.1", "content-type": "application/json", "x-telegram-bot-api-secret-token": "test-token"});
  for (const [key, value] of Object.entries(headers)) value === null ? h.delete(key) : h.set(key, value);
  return new Request("https://" + host + p, {method, headers: h, ...(method === "POST" ? {body, duplex: "half"} : {})});
}
function setup(response = new Response(null, {status: 200})) {
  const captured = [];
  const handle = makeHandler(async (...args) => {captured.push(args); return response;});
  return {captured, run: (input, env = config) => handle(request(input), env)};
}

test("two exact child routes, both provider ranges, only intentional header values", async () => {
  for (const [path, ip] of [[WEB, "149.154.175.255"], [NOT, "91.108.4.0"], [NOT, "91.108.7.255"]]) {
    const {captured, run} = setup(new Response("not relayed", {status: 201, headers: {"set-cookie": "private", "location": "https://outside.invalid"}}));
    const res = await run({path, headers: {"cf-connecting-ip": ip, "cookie": "untrusted", "authorization": "untrusted", "x-forwarded-for": "untrusted", "x-real-ip": "untrusted", "x-nokmel-staging-telegram-edge": "untrusted", "content-type": "application/json; charset=UTF-8"}});
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "");
    assert.equal(res.headers.get("location"), null);
    assert.equal(res.headers.get("set-cookie"), null);
    assert.equal(captured.length, 1);
    const [url, opt] = captured[0];
    assert.equal(url, TARGET + path);
    assert.equal(opt.method, "POST");
    assert.equal(opt.redirect, "manual");
    assert.equal(new TextDecoder().decode(opt.body), '{"update_id":1}');
    assert.deepEqual(opt.headers, {
      "content-type": "application/json; charset=UTF-8",
      "x-telegram-bot-api-secret-token": "test-token",
      "x-nokmel-staging-telegram-edge": FAKE_EDGE,
    });
  }
});

test("default closed, no origin edits/credentials/query/path/non-TLS, no host mismatch", async () => {
  const {captured, run} = setup();
  for (const e of [{}, {...config, NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: "short"}, ...[
    TARGET + "/other", TARGET + "?query", "http://isolated-pilot-fixture.onrender.com",
    "https://evil.example", "https://outside.invalid@isolated-pilot-fixture.onrender.com",
    "https://isolated-pilot-fixture.onrender.com.evil.invalid", TARGET + ":443",
  ].map(RENDER_STAGING_ORIGIN => ({...config, RENDER_STAGING_ORIGIN}))]) {
    assert.equal((await run({}, e)).status, 503);
  }
  assert.equal((await run({host:"alias.example.invalid"})).status, 404);
  assert.equal(captured.length,0);
});

test("source rules are strict and spoofed forwarding or Worker subrequests do not pass", async () => {
  const {captured, run} = setup();
  for (const ip of [null, "149.154.159.255", "149.154.176.0", "91.108.3.255", "91.108.8.0", "91.108.4.256", "091.108.4.1", "91.108.4.1, 192.0.2.1", "::ffff:91.108.4.1", "2a06:98c0:3600::103"]) {
    assert.equal((await run({headers: {"cf-connecting-ip": ip, "x-forwarded-for": "91.108.4.1", "x-real-ip": "91.108.4.1"}})).status,403);
  }
  assert.equal((await run({headers: {"cf-worker": "another.example.invalid"}})).status,403);
  assert.equal(captured.length,0);
});

test("denies manager, admin, queries, invalid UUIDs/encodings and non-POST", async () => {
  const {captured, run} = setup();
  for (const path of ["/api/channels/managed/telegram/storefront/webhook", "/ar/admin", WEB + "?", WEB + "?x=1", WEB + "/", WEB.replace("telegram","Telegram"), WEB.replace("12345678","%312345678"), WEB.replace("a234","c234"), WEB.replace("123456789abc","123456789abC")]) {
    assert.equal((await run({path})).status,404,path);
  }
  assert.equal((await run({method:"GET"})).status,405);
  assert.equal(captured.length,0);
});

test("missing or malformed provider header or non-JSON/encoded payload is rejected", async () => {
  const {captured, run} = setup();
  for (const value of [null, "", "bad, token", "bad/token", "x".repeat(257)]) {
    assert.equal((await run({headers:{"x-telegram-bot-api-secret-token":value}})).status,403);
  }
  for (const type of [null, "text/plain", "application/json; charset=latin-1"]) {
    assert.equal((await run({headers:{"content-type":type}})).status,415);
  }
  assert.equal((await run({headers:{"content-encoding":"gzip"}})).status,415);
  assert.equal(captured.length,0);
});

test("bounded complete read before forwarding, covers chunks and false length", async () => {
  const exact = setup();
  assert.equal((await exact.run({body:new Uint8Array(65536)})).status,200);
  assert.equal(exact.captured[0][1].body.byteLength,65536);
  const {captured, run} = setup();
  const tooLarge = new ReadableStream({start(c){c.enqueue(new Uint8Array(65536));c.enqueue(new Uint8Array(1));c.close();}});
  assert.equal((await run({body:tooLarge, headers:{"content-length":"1"}})).status,413);
  assert.equal((await run({headers:{"content-length":"65537"}})).status,413);
  assert.equal((await run({headers:{"content-length":"1"}})).status,400);
  assert.equal((await run({headers:{"content-length":"1, 20"}})).status,400);
  assert.equal((await run({body:""})).status,400);
  assert.equal(captured.length,0);
});

test("redirect cannot cause another request or expose response; failures retry at provider", async () => {
  const a = setup(new Response("private", {status:307,headers:{location:"https://outside.invalid"}}));
  const res = await a.run();
  assert.equal(res.status,502);
  assert.equal(res.headers.get("location"),null);
  assert.equal(await res.text(),"");
  assert.equal(a.captured.length,1);
  const b = setup(new Response("private", {status:503}));
  assert.equal((await b.run()).status,503);
  let calls=0;
  const failing=makeHandler(async () => {calls++; throw new Error("private");});
  assert.equal((await failing(request(),config)).status,502);
  assert.equal(calls,1);
});
