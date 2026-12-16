import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createApp } from "./app.ts";
import { loadAssets } from "./assets.ts";

const ORIGIN = "http://larkspur.bae6.localhost:8300";

async function setup(
  overrides: { ready?: () => boolean; chat?: (r: Request) => Promise<Response> } = {},
) {
  const seen: { session: Request[]; chat: Request[] } = { session: [], chat: [] };
  const app = createApp({
    session: async (request) => {
      seen.session.push(request);
      return new Response(null, {
        status: 204,
        headers: [
          ["set-cookie", "a=1"],
          ["set-cookie", "b=2"],
        ],
      });
    },
    chat:
      overrides.chat ??
      (async (request) => {
        seen.chat.push(request);
        return new Response(await request.text());
      }),
    assets: await loadAssets(),
    origin: ORIGIN,
    ready: overrides.ready ?? (() => true),
  });
  const get = (path: string, init?: RequestInit) => app(new Request(`${ORIGIN}${path}`, init));
  return { app, get, seen };
}

describe("app", () => {
  it("answers the liveness probe", async () => {
    const { get } = await setup();
    assert.equal((await get("/healthz")).status, 200);
  });

  it("fails the readiness probe while draining", async () => {
    const { get } = await setup({ ready: () => false });
    assert.equal((await get("/readyz")).status, 503);
    assert.equal((await get("/healthz")).status, 200);
  });

  it("sets security headers on every response", async () => {
    const { get } = await setup();
    for (const path of ["/", "/healthz", "/missing", "/auth/me"]) {
      const headers = (await get(path)).headers;
      assert.match(headers.get("content-security-policy") ?? "", /script-src 'self'/);
      assert.equal(headers.get("x-content-type-options"), "nosniff");
      assert.equal(headers.get("referrer-policy"), "no-referrer");
    }
  });

  it("restricts the CSP so nothing but the app's own scripts run", async () => {
    const { get } = await setup();
    const csp = (await get("/")).headers.get("content-security-policy") ?? "";
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /script-src[^;]*unsafe/);
  });

  it("sends HSTS only for an https origin", async () => {
    const { get } = await setup();
    assert.equal((await get("/")).headers.get("strict-transport-security"), null);
    const secure = createApp({
      session: async () => new Response(),
      chat: async () => new Response(),
      assets: new Map(),
      origin: "https://chat.example.org",
      ready: () => true,
    });
    const response = await secure(new Request("https://chat.example.org/healthz"));
    assert.ok(response.headers.get("strict-transport-security"));
  });

  it("mounts the session handler under /auth and keeps every cookie", async () => {
    const { get, seen } = await setup();
    const response = await get("/auth/me?x=1", { headers: { cookie: "s=1" } });
    const [forwarded] = seen.session;
    assert.equal(new URL(forwarded?.url ?? "").pathname, "/me");
    assert.equal(new URL(forwarded?.url ?? "").search, "?x=1");
    assert.equal(forwarded?.headers.get("cookie"), "s=1");
    assert.deepEqual(response.headers.getSetCookie(), ["a=1", "b=2"]);
  });

  it("mounts the chat handler under /api and passes the body through", async () => {
    const { get, seen } = await setup();
    const response = await get("/api/messages", {
      method: "POST",
      body: '{"hello":"world"}',
      headers: { origin: ORIGIN },
    });
    assert.equal(new URL(seen.chat[0]?.url ?? "").pathname, "/messages");
    assert.equal(await response.text(), '{"hello":"world"}');
  });

  it("turns a handler crash into a 500 without detail", async () => {
    const { get } = await setup({
      chat: async () => {
        throw new Error("secret detail");
      },
    });
    const originalError = console.error;
    console.error = () => {};
    try {
      const response = await get("/api/models");
      assert.equal(response.status, 500);
      assert.doesNotMatch(await response.text(), /secret/);
    } finally {
      console.error = originalError;
    }
  });

  it("answers 404 for unknown paths and non-read methods on assets", async () => {
    const { get } = await setup();
    assert.equal((await get("/nope")).status, 404);
    assert.equal((await get("/", { method: "POST" })).status, 404);
  });
});

describe("assets", () => {
  it("serves the elements as browser-ready modules", async () => {
    const { get } = await setup();
    const response = await get("/assets/elements/chat.ts");
    assert.match(response.headers.get("content-type") ?? "", /javascript/);
    const source = await response.text();
    assert.match(source, /from "\/assets\/protocol\/index\.ts"/);
    assert.doesNotMatch(source, /@bae6-chat\//);
    assert.doesNotMatch(source, /\bimport type\b|: ChatMessage\[\]/);
  });

  it("serves the page", async () => {
    const { get } = await setup();
    const response = await get("/");
    assert.match(response.headers.get("content-type") ?? "", /text\/html/);
    assert.match(await response.text(), /<bae6-chat/);
  });

  it("never serves tests or test setup", async () => {
    const { get } = await setup();
    assert.equal((await get("/assets/elements/chat.test.ts")).status, 404);
    assert.equal((await get("/assets/elements/dom-setup.ts")).status, 404);
  });
});
