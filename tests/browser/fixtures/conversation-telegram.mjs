// Loaded only by the synthetic conversations browser server.
const realFetch = globalThis.fetch.bind(globalThis);
let messageId = 70_000;

globalThis.fetch = function (input, init) {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== "https://api.telegram.org") return realFetch(input, init);
  if (!/^\/bot88000[124]:A{35}\/sendMessage$/.test(url.pathname) || init?.method !== "POST") {
    throw new Error("Unexpected Telegram request in conversation browser test");
  }
  return Promise.resolve(Response.json({ ok: true, result: { message_id: ++messageId } }));
};
