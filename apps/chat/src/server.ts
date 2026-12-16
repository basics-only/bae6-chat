import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";

export type ServeOptions = {
  host: string;
  port: number;
  /** URLs are built from this, never from the client's Host header. */
  origin: string;
  drainMs: number;
};

export type Running = { port: number; shutdown: () => Promise<void> };

function toRequest(req: IncomingMessage, res: ServerResponse, origin: string): Request {
  const aborted = new AbortController();
  res.on("close", () => {
    if (!res.writableFinished) aborted.abort();
  });
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  const body = req.method === "GET" || req.method === "HEAD" ? null : Readable.toWeb(req);
  return new Request(new URL(req.url ?? "/", origin), {
    method: req.method,
    headers,
    body: body as ReadableStream | null,
    signal: aborted.signal,
    duplex: "half",
  });
}

async function send(response: Response, res: ServerResponse, head: boolean): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  for (const [name, value] of response.headers) {
    if (name !== "set-cookie") headers[name] = value;
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) headers["set-cookie"] = cookies;
  res.writeHead(response.status, headers);
  if (!response.body || head) return void res.end();
  res.flushHeaders();
  const reader = response.body.getReader();
  res.on("close", () => void reader.cancel().catch(() => {}));
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!res.write(value)) await new Promise((resolve) => res.once("drain", resolve));
    if (res.destroyed) return;
  }
  res.end();
}

export function serve(
  handler: (request: Request) => Promise<Response>,
  options: ServeOptions,
): Promise<Running> {
  const server: Server = createServer({ maxHeaderSize: 16 * 1024 }, (req, res) => {
    handler(toRequest(req, res, options.origin))
      .then((response) => send(response, res, req.method === "HEAD"))
      .catch(() => res.destroy());
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  function shutdown(): Promise<void> {
    return new Promise((resolve) => {
      const force = setTimeout(() => server.closeAllConnections(), options.drainMs);
      server.close(() => {
        clearTimeout(force);
        resolve();
      });
      server.closeIdleConnections();
    });
  }

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host, () =>
      resolve({ port: (server.address() as AddressInfo).port, shutdown }),
    );
  });
}
