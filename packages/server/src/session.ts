import { createHash } from "node:crypto";
import { readBounded } from "./bounded.ts";
import { fetchWithHost } from "./transport.ts";

export const SESSION_COOKIE = "__Host-bae6-session";
export const CSRF_COOKIE = "__Host-bae6-csrf";

const SESSION_TOKEN_TYPE = "urn:bae6:params:oauth:token-type:session";
const TOKEN_EXCHANGE_GRANT = "urn:ietf:params:oauth:grant-type:token-exchange";
const RETURN_TO = /^\/(?!\/)[A-Za-z0-9._~!$&'()*+,;=:@/?-]{0,1023}$/;
const PROVIDER = /^[a-z0-9][a-z0-9-]{0,62}$/;
const AUTHN_TIMEOUT_MS = 5000;
const MAX_AUTHN_BYTES = 16 * 1024;
const MAX_RELAY_QUERY_CHARS = 4096;
const CACHE_SKEW_MS = 30_000;

export class UnauthenticatedError extends Error {}
export class AuthnUnavailableError extends Error {}

export type SessionOptions = {
  /** Where authn is reachable. Its tenant is resolved from the app's own host, sent as Host. */
  authnUrl: string;
  /** The chat app's own origin; writes from any other origin are refused. */
  origin: string;
  clientSecret: string;
  defaultProvider: string;
  /** Audiences the app may ask authn to mint tokens for. */
  audiences: readonly string[];
  cacheEntries?: number;
  now?: () => number;
  fetchImpl?: typeof fetch;
};

export type Me = { id: string; tenantId: string; orgPath: string[] };

export type Session = {
  handler: (request: Request) => Promise<Response>;
  tokenFor: (request: Request, audience: string) => Promise<string>;
  whoami: (request: Request) => Promise<Me>;
};

type CacheEntry = { token: string; expiresAt: number };

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

const failure = (status: number, code: string) => json(status, { error: code });

function cookieValue(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === name) return value.join("=") || undefined;
  }
  return undefined;
}

export function createSession(options: SessionOptions): Session {
  const authn = new URL(options.authnUrl);
  const chatOrigin = new URL(options.origin).origin;
  const chatHost = new URL(options.origin).host;
  if (options.clientSecret === "") throw new Error("clientSecret is required");
  if (!PROVIDER.test(options.defaultProvider)) throw new Error("defaultProvider is invalid");
  const fetchImpl = options.fetchImpl ?? fetchWithHost;
  const now = options.now ?? Date.now;
  const maxEntries = options.cacheEntries ?? 1000;
  const cache = new Map<string, CacheEntry>();

  async function callAuthn(
    path: string,
    init: { method?: string; headers: Record<string, string>; body?: string },
  ): Promise<{ res: Response; text: string }> {
    try {
      const res = await fetchImpl(new URL(path, authn), {
        ...init,
        headers: { ...init.headers, host: chatHost },
        redirect: "manual",
        signal: AbortSignal.timeout(AUTHN_TIMEOUT_MS),
      });
      return { res, text: await readBounded(res, MAX_AUTHN_BYTES) };
    } catch {
      throw new AuthnUnavailableError("authn unreachable");
    }
  }

  const sessionOf = (request: Request): string => {
    const session = cookieValue(request, SESSION_COOKIE);
    if (!session) throw new UnauthenticatedError();
    return session;
  };

  async function tokenFor(request: Request, audience: string): Promise<string> {
    if (!options.audiences.includes(audience))
      throw new Error(`audience ${audience} is not allowed`);
    const session = sessionOf(request);
    const key = createHash("sha256").update(`${audience}\0${session}`).digest("hex");
    const hit = cache.get(key);
    if (hit && hit.expiresAt > now()) return hit.token;
    cache.delete(key);

    const { res, text } = await callAuthn("/auth/token", {
      method: "POST",
      headers: {
        authorization: `Bearer ${options.clientSecret}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: TOKEN_EXCHANGE_GRANT,
        subject_token: session,
        subject_token_type: SESSION_TOKEN_TYPE,
        audience,
      }).toString(),
    });
    if (res.status === 400 || res.status === 401) throw new UnauthenticatedError();
    if (!res.ok) throw new AuthnUnavailableError(`authn answered HTTP ${res.status}`);
    const body = parse(text);
    if (
      typeof body?.access_token !== "string" ||
      body.token_type !== "Bearer" ||
      !Number.isInteger(body.expires_in) ||
      (body.expires_in as number) < 1
    ) {
      throw new AuthnUnavailableError("authn returned an unusable token");
    }
    const expiresAt = now() + (body.expires_in as number) * 1000 - CACHE_SKEW_MS;
    if (expiresAt > now()) {
      if (cache.size >= maxEntries) cache.delete(cache.keys().next().value as string);
      cache.set(key, { token: body.access_token, expiresAt });
    }
    return body.access_token;
  }

  async function whoami(request: Request): Promise<Me> {
    const { res, text } = await callAuthn("/auth/me", {
      headers: { cookie: `${SESSION_COOKIE}=${sessionOf(request)}` },
    });
    if (res.status === 401) throw new UnauthenticatedError();
    const body = parse(text);
    const principal = body?.principal as Record<string, unknown> | undefined;
    if (
      !res.ok ||
      typeof principal?.id !== "string" ||
      typeof principal.tenantId !== "string" ||
      !Array.isArray(body?.orgPath)
    ) {
      throw new AuthnUnavailableError(`authn answered HTTP ${res.status}`);
    }
    return {
      id: principal.id,
      tenantId: principal.tenantId,
      orgPath: body.orgPath.filter((p): p is string => typeof p === "string"),
    };
  }

  async function logout(request: Request): Promise<Response> {
    const session = sessionOf(request);
    const csrf = cookieValue(request, CSRF_COOKIE);
    const { res } = await callAuthn("/auth/logout", {
      method: "POST",
      headers: {
        origin: chatOrigin,
        cookie: `${SESSION_COOKIE}=${session}${csrf ? `; ${CSRF_COOKIE}=${csrf}` : ""}`,
        "x-csrf-token": request.headers.get("x-csrf-token") ?? "",
      },
    });
    if (res.status === 401) throw new UnauthenticatedError();
    if (res.status === 403) return failure(403, "forbidden");
    if (res.status !== 204) throw new AuthnUnavailableError(`authn answered HTTP ${res.status}`);
    const headers = new Headers({ "cache-control": "no-store" });
    for (const cookie of res.headers.getSetCookie()) headers.append("set-cookie", cookie);
    return new Response(null, { status: 204, headers });
  }

  function login(url: URL): Response {
    const provider = url.searchParams.get("provider") ?? options.defaultProvider;
    const returnTo = url.searchParams.get("returnTo") ?? "/";
    if (!PROVIDER.test(provider) || !RETURN_TO.test(returnTo))
      return failure(400, "invalid_request");
    const target = new URL(`/auth/login/${provider}`, chatOrigin);
    target.searchParams.set("returnTo", returnTo);
    return new Response(null, {
      status: 302,
      headers: { location: target.href, "cache-control": "no-store" },
    });
  }

  /** The browser talks to authn only through the app, so its cookies and redirects stay on the app's origin. */
  async function relay(request: Request, url: URL, step: string, provider: string) {
    if (!PROVIDER.test(provider) || url.search.length > MAX_RELAY_QUERY_CHARS) {
      return failure(400, "invalid_request");
    }
    const { res, text } = await callAuthn(`/auth/${step}/${provider}${url.search}`, {
      headers: { cookie: request.headers.get("cookie") ?? "" },
    });
    const headers = new Headers({ "cache-control": "no-store" });
    for (const name of ["location", "content-type"]) {
      const value = res.headers.get(name);
      if (value) headers.set(name, value);
    }
    for (const cookie of res.headers.getSetCookie()) headers.append("set-cookie", cookie);
    return new Response(text === "" ? null : text, { status: res.status, headers });
  }

  async function handler(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const safe = request.method === "GET" || request.method === "HEAD";
    if (!safe && request.headers.get("origin") !== chatOrigin) return failure(403, "forbidden");
    try {
      if (request.method === "GET" && url.pathname === "/login") return login(url);
      const step = /^\/(login|callback)\/([^/]+)$/.exec(url.pathname);
      if (request.method === "GET" && step) {
        return await relay(request, url, step[1] as string, step[2] as string);
      }
      if (request.method === "GET" && url.pathname === "/me")
        return json(200, await whoami(request));
      if (request.method === "POST" && url.pathname === "/logout") return await logout(request);
      return failure(404, "not_found");
    } catch (err) {
      if (err instanceof UnauthenticatedError) return failure(401, "unauthenticated");
      if (err instanceof AuthnUnavailableError) return failure(503, "authn_unavailable");
      throw err;
    }
  }

  return { handler, tokenFor, whoami };
}

function parse(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
