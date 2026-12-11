import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer, type Server } from "node:https";

/** Preserve production Secure/Host-only cookies with the disposable fixture certificate. */
export async function startFounderBrowserTlsProxy(port: number, upstreamPort: number): Promise<Server> {
  const tlsDirectory = process.env.FOUNDER_CONSOLE_TLS_DIR;
  if (!tlsDirectory) throw new Error("Local fixture TLS directory is required.");
  const proxy = createServer({
    key: readFileSync(`${tlsDirectory}/server.key`),
    cert: readFileSync(`${tlsDirectory}/server.crt`),
  }, (incoming, outgoing) => {
    const upstream = httpRequest({
      hostname: "127.0.0.1", port: upstreamPort, path: incoming.url,
      method: incoming.method,
      headers: { ...incoming.headers, "x-forwarded-proto": "https" },
    }, (response) => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers);
      response.pipe(outgoing);
    });
    upstream.on("error", () => {
      if (!outgoing.headersSent) outgoing.writeHead(502);
      outgoing.end();
    });
    incoming.pipe(upstream);
  });
  await new Promise<void>((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(port, "127.0.0.1", resolve);
  });
  return proxy;
}
