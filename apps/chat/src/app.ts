import type { Asset } from "./assets.ts";

export type AppOptions = {
  session: (request: Request) => Promise<Response>;
  chat: (request: Request) => Promise<Response>;
  assets: ReadonlyMap<string, Asset>;
  origin: string;
  ready: () => boolean;
};

// style-src allows inline styles because the elements style their shadow roots with <style> tags.
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

function rebase(request: Request, prefix: string): Request {
  const url = new URL(request.url);
  url.pathname = url.pathname.slice(prefix.length) || "/";
  return new Request(url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    signal: request.signal,
    duplex: "half",
  });
}

const text = (status: number, body: string) =>
  new Response(body, {
    status,
    headers: { "content-type": "text/plain", "cache-control": "no-store" },
  });

export function createApp(options: AppOptions): (request: Request) => Promise<Response> {
  const hsts = new URL(options.origin).protocol === "https:";

  async function route(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const read = request.method === "GET" || request.method === "HEAD";
    if (read && pathname === "/healthz") return text(200, "ok");
    if (read && pathname === "/readyz")
      return options.ready() ? text(200, "ready") : text(503, "draining");
    if (pathname.startsWith("/auth/")) return options.session(rebase(request, "/auth"));
    if (pathname.startsWith("/api/")) return options.chat(rebase(request, "/api"));
    const asset = read ? options.assets.get(pathname) : undefined;
    if (!asset) return text(404, "not found");
    return new Response(asset.body, {
      headers: { "content-type": asset.type, "cache-control": "no-cache" },
    });
  }

  return async (request) => {
    let response: Response;
    try {
      response = await route(request);
    } catch (error) {
      console.error(error);
      response = text(500, "internal error");
    }
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
    if (hsts) headers.set("strict-transport-security", "max-age=31536000");
    return new Response(response.body, { status: response.status, headers });
  };
}
