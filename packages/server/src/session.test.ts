import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AuthnUnavailableError,
  CSRF_COOKIE,
  createSession,
  SESSION_COOKIE,
  UnauthenticatedError,
} from "./index.ts";

type Call = { path: string; init: RequestInit };

function setup(
  answer: (call: Call) => Response | Promise<Response>,
  overrides: { cacheEntries?: number } = {},
) {
  const calls: Call[] = [];
  let clock = 1_000_000;
  const fetchImpl = (async (input: URL, init: RequestInit) => {
    const call = { path: input.pathname, init };
    calls.push(call);
    return answer(call);
  }) as unknown as typeof fetch;
  const session = createSession({
    authnUrl: "http://larkspur.bae6.localhost:8092",
    origin: "http://larkspur.bae6.localhost:8200",
    clientSecret: "client-secret",
    defaultProvider: "keycloak",
    audiences: ["bae6-ai", "bae6-context"],
    now: () => clock,
    fetchImpl,
    ...overrides,
  });
  const advance = (ms: number) => {
    clock += ms;
  };
  return { session, calls, advance };
}

const exchanged = (expiresIn = 300) =>
  new Response(
    JSON.stringify({ access_token: "tok", token_type: "Bearer", expires_in: expiresIn }),
  );

const asUser = (path: string, init: RequestInit = {}, session = "sess-1") =>
  new Request(`http://larkspur.bae6.localhost:8200${path}`, {
    ...init,
    headers: {
      cookie: `${SESSION_COOKIE}=${session}; ${CSRF_COOKIE}=csrf-1`,
      origin: "http://larkspur.bae6.localhost:8200",
      ...init.headers,
    },
  });

describe("token exchange", () => {
  it("sends the session to authn once and serves repeats from the cache until expiry", async () => {
    const { session, calls, advance } = setup(() => exchanged(300));
    assert.equal(await session.tokenFor(asUser("/"), "bae6-ai"), "tok");
    assert.equal(await session.tokenFor(asUser("/"), "bae6-ai"), "tok");
    assert.equal(calls.length, 1);
    const first = (calls[0] as Call).init;
    const sent = new URLSearchParams(first.body as string);
    assert.equal(sent.get("subject_token"), "sess-1");
    assert.equal(sent.get("audience"), "bae6-ai");
    assert.equal((first.headers as Record<string, string>).authorization, "Bearer client-secret");
    advance(300_000);
    await session.tokenFor(asUser("/"), "bae6-ai");
    assert.equal(calls.length, 2);
  });

  it("keeps a separate token per audience and per session", async () => {
    const { session, calls } = setup(() => exchanged());
    await session.tokenFor(asUser("/"), "bae6-ai");
    await session.tokenFor(asUser("/"), "bae6-context");
    await session.tokenFor(asUser("/", {}, "sess-2"), "bae6-ai");
    assert.equal(calls.length, 3);
  });

  it("evicts the oldest entry when the cache is full", async () => {
    const { session, calls } = setup(() => exchanged(), { cacheEntries: 1 });
    await session.tokenFor(asUser("/", {}, "a"), "bae6-ai");
    await session.tokenFor(asUser("/", {}, "b"), "bae6-ai");
    await session.tokenFor(asUser("/", {}, "a"), "bae6-ai");
    assert.equal(calls.length, 3);
  });

  it("refuses an audience the app was not configured for without calling authn", async () => {
    const { session, calls } = setup(() => exchanged());
    await assert.rejects(session.tokenFor(asUser("/"), "other"), /not allowed/);
    assert.equal(calls.length, 0);
  });

  it("treats a missing cookie or a rejected session as unauthenticated", async () => {
    const { session } = setup(() => new Response("{}", { status: 400 }));
    await assert.rejects(
      session.tokenFor(new Request("http://x/"), "bae6-ai"),
      UnauthenticatedError,
    );
    await assert.rejects(session.tokenFor(asUser("/"), "bae6-ai"), UnauthenticatedError);
  });

  it("reports an authn failure or malformed token as unavailable, never as a token", async () => {
    const down = setup(() => new Response("oops", { status: 500 }));
    await assert.rejects(down.session.tokenFor(asUser("/"), "bae6-ai"), AuthnUnavailableError);
    const junk = setup(() => new Response(JSON.stringify({ access_token: "t" })));
    await assert.rejects(junk.session.tokenFor(asUser("/"), "bae6-ai"), AuthnUnavailableError);
  });

  it("does not cache a token that is already about to expire", async () => {
    const { session, calls } = setup(() => exchanged(10));
    await session.tokenFor(asUser("/"), "bae6-ai");
    await session.tokenFor(asUser("/"), "bae6-ai");
    assert.equal(calls.length, 2);
  });
});

describe("session routes", () => {
  it("returns only the principal id, tenant and org path from /me", async () => {
    const { session } = setup(
      () =>
        new Response(
          JSON.stringify({
            principal: { id: "prn_1", tenantId: "larkspur", type: "user", status: "active" },
            orgPath: ["larkspur", "engineering"],
          }),
        ),
    );
    const res = await session.handler(asUser("/me"));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      id: "prn_1",
      tenantId: "larkspur",
      orgPath: ["larkspur", "engineering"],
    });
  });

  it("answers 401 without a session and 503 when authn is down", async () => {
    const anon = setup(() => exchanged());
    assert.equal((await anon.session.handler(new Request("http://x/me"))).status, 401);
    assert.equal(anon.calls.length, 0);

    const unreachable = setup(() => {
      throw new TypeError("fetch failed");
    });
    assert.equal((await unreachable.session.handler(asUser("/me"))).status, 503);
    const failing = setup(() => new Response("", { status: 502 }));
    assert.equal((await failing.session.handler(asUser("/me"))).status, 503);
  });

  it("redirects login within the app and refuses a return target off the app", async () => {
    const { session, calls } = setup(() => exchanged());
    const ok = await session.handler(asUser("/login?returnTo=/chat%3Fa%3D1"));
    assert.equal(ok.status, 302);
    assert.equal(
      ok.headers.get("location"),
      "http://larkspur.bae6.localhost:8200/auth/login/keycloak?returnTo=%2Fchat%3Fa%3D1",
    );
    for (const bad of ["//evil.example", "https://evil.example", "/a b"]) {
      const res = await session.handler(asUser(`/login?returnTo=${encodeURIComponent(bad)}`));
      assert.equal(res.status, 400, bad);
    }
    assert.equal((await session.handler(asUser("/login?provider=../x"))).status, 400);
    assert.equal(calls.length, 0);
  });

  it("refuses a cross-site or origin-less logout without calling authn", async () => {
    const { session, calls } = setup(() => new Response(null, { status: 204 }));
    const foreign = asUser("/logout", {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
    assert.equal((await session.handler(foreign)).status, 403);
    const bare = new Request("http://larkspur.bae6.localhost:8200/logout", {
      method: "POST",
      headers: { cookie: `${SESSION_COOKIE}=sess-1` },
    });
    assert.equal((await session.handler(bare)).status, 403);
    assert.equal(calls.length, 0);
  });

  it("logs out through authn as the app's backend and relays the cleared cookies", async () => {
    const { session, calls } = setup(() => {
      const headers = new Headers();
      headers.append("set-cookie", `${SESSION_COOKIE}=; Max-Age=0; Path=/`);
      headers.append("set-cookie", `${CSRF_COOKIE}=; Max-Age=0; Path=/`);
      return new Response(null, { status: 204, headers });
    });
    const res = await session.handler(
      asUser("/logout", { method: "POST", headers: { "x-csrf-token": "csrf-1" } }),
    );
    assert.equal(res.status, 204);
    assert.equal(res.headers.getSetCookie().length, 2);
    const sent = (calls[0] as Call).init.headers as Record<string, string>;
    assert.equal(sent.origin, "http://larkspur.bae6.localhost:8200");
    assert.equal(sent["x-csrf-token"], "csrf-1");
  });

  it("presents the app's own host to authn on every call", async () => {
    const { session, calls } = setup((call) =>
      call.path === "/auth/me"
        ? Response.json({ principal: { id: "p", tenantId: "t" }, orgPath: [] })
        : call.path === "/auth/logout"
          ? new Response(null, { status: 204 })
          : exchanged(),
    );
    await session.tokenFor(asUser("/"), "bae6-ai");
    await session.handler(asUser("/me"));
    await session.handler(asUser("/logout", { method: "POST" }));
    await session.handler(asUser("/login/keycloak"));
    assert.deepEqual(
      calls.map((c) => (c.init.headers as Record<string, string>).host),
      Array(4).fill("larkspur.bae6.localhost:8200"),
    );
  });

  it("relays the login redirect and its state cookie from authn", async () => {
    const { session, calls } = setup(() => {
      const headers = new Headers({ location: "http://keycloak.example/auth?state=s" });
      headers.append("set-cookie", "__Host-login-s=abc; Path=/; HttpOnly");
      return new Response(null, { status: 302, headers });
    });
    const res = await session.handler(asUser("/login/keycloak?returnTo=%2F"));
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "http://keycloak.example/auth?state=s");
    assert.deepEqual(res.headers.getSetCookie(), ["__Host-login-s=abc; Path=/; HttpOnly"]);
    assert.equal(calls[0]?.path, "/auth/login/keycloak");
  });

  it("relays the callback with the browser's cookies and returns the session cookies", async () => {
    const { session, calls } = setup(() => {
      const headers = new Headers({ location: "/" });
      headers.append("set-cookie", `${SESSION_COOKIE}=new; Path=/; HttpOnly`);
      return new Response(null, { status: 303, headers });
    });
    const res = await session.handler(asUser("/callback/keycloak?code=c&state=s"));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/");
    assert.equal(res.headers.getSetCookie().length, 1);
    assert.equal(calls[0]?.path, "/auth/callback/keycloak");
    const sent = calls[0]?.init.headers as Record<string, string>;
    assert.match(sent.cookie ?? "", /sess-1/);
  });

  it("refuses a relay for a bad provider or an oversized query without calling authn", async () => {
    const { session, calls } = setup(() => exchanged());
    assert.equal((await session.handler(asUser("/login/Bad_Provider"))).status, 400);
    assert.equal(
      (await session.handler(asUser(`/callback/keycloak?x=${"a".repeat(5000)}`))).status,
      400,
    );
    assert.equal(calls.length, 0);
  });

  it("answers 503 when authn is down during a relay", async () => {
    const { session } = setup(() => {
      throw new Error("down");
    });
    assert.equal((await session.handler(asUser("/callback/keycloak?code=c&state=s"))).status, 503);
  });

  it("passes authn's refusal of a wrong CSRF token through as 403", async () => {
    const { session } = setup(() => new Response("{}", { status: 403 }));
    const res = await session.handler(asUser("/logout", { method: "POST" }));
    assert.equal(res.status, 403);
  });

  it("answers 404 for unknown routes", async () => {
    const { session } = setup(() => exchanged());
    assert.equal((await session.handler(asUser("/nope"))).status, 404);
  });
});
