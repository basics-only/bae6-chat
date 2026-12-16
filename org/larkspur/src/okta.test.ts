import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadOrg, provisionOkta } from "./index.ts";

type Json = Record<string, unknown>;

function fakeOkta(seed: { apps?: Json[]; claims?: Json[] } = {}) {
  const groups: Json[] = [];
  const users: Json[] = [];
  const memberships: string[] = [];
  const appGroups: string[] = [];
  const apps: Json[] = [...(seed.apps ?? [])];
  const claims: Json[] = [...(seed.claims ?? [])];
  const calls: string[] = [];
  let next = 0;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetchImpl = (async (input: URL, init: RequestInit) => {
    const method = init.method ?? "GET";
    const path = input.pathname;
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push(`${method} ${path}`);
    assert.equal((init.headers as Record<string, string>).authorization, "SSWS token-1");

    if (method === "GET" && path === "/api/v1/groups") return json(groups);
    if (method === "POST" && path === "/api/v1/groups") {
      const group = { id: `g${next++}`, ...body };
      groups.push(group);
      return json(group);
    }
    if (method === "GET" && path === "/api/v1/users") return json(users);
    if (method === "POST" && path === "/api/v1/users") {
      const user = { id: `u${next++}`, profile: body.profile };
      users.push(user);
      return json(user);
    }
    if (method === "PUT" && path.startsWith("/api/v1/groups/")) {
      memberships.push(path);
      return new Response(null, { status: 204 });
    }
    if (method === "GET" && path === "/api/v1/apps") return json(apps);
    if (method === "POST" && path === "/api/v1/apps") {
      const app = {
        id: "a1",
        label: body.label,
        credentials: { oauthClient: { client_id: "cid", client_secret: "csecret" } },
        body,
      };
      apps.push(app);
      return json(app);
    }
    if (method === "PUT" && path.startsWith("/api/v1/apps/")) {
      appGroups.push(path);
      return new Response(null, { status: 204 });
    }
    if (path === "/api/v1/authorizationServers/default/claims") {
      if (method === "GET") return json(claims);
      claims.push(body);
      return json(body);
    }
    return new Response("unexpected", { status: 500 });
  }) as unknown as typeof fetch;

  return { fetchImpl, groups, users, memberships, appGroups, apps, claims, calls };
}

const options = (fetchImpl: typeof fetch) => ({
  orgUrl: "https://dev-1.okta.com",
  apiToken: "token-1",
  devPassword: "Dev-only-pass-1",
  authnOrigin: "http://larkspur.bae6.localhost:8092",
  clientLabel: "bae6-chat",
  fetchImpl,
});

describe("provisionOkta", () => {
  const org = loadOrg();
  const active = org.personas.filter((p) => p.status === "active");

  it("creates a group per unit and flat group, and a user per active persona only", async () => {
    const okta = fakeOkta();
    await provisionOkta(org, options(okta.fetchImpl));
    assert.equal(okta.groups.length, org.units.length + org.groups.length);
    assert.deepEqual(
      okta.users.map((u) => (u.profile as Json).login).sort(),
      active.map((p) => p.email).sort(),
    );
  });

  it("puts a persona in its unit and flat groups", async () => {
    const okta = fakeOkta();
    await provisionOkta(org, options(okta.fetchImpl));
    const expected = active.reduce((n, p) => n + new Set([p.unit, ...p.groups]).size, 0);
    assert.equal(okta.memberships.length, expected);
  });

  it("returns the client and the default authorization server issuer", async () => {
    const okta = fakeOkta();
    const client = await provisionOkta(org, options(okta.fetchImpl));
    assert.deepEqual(client, {
      issuer: "https://dev-1.okta.com/oauth2/default",
      clientId: "cid",
      clientSecret: "csecret",
    });
  });

  it("registers only the authn okta callback and the code grant", async () => {
    const okta = fakeOkta();
    await provisionOkta(org, options(okta.fetchImpl));
    const body = okta.apps[0]?.body as { settings: { oauthClient: Json } };
    assert.deepEqual(body.settings.oauthClient.redirect_uris, [
      "http://larkspur.bae6.localhost:8092/auth/callback/okta",
    ]);
    assert.deepEqual(body.settings.oauthClient.grant_types, ["authorization_code"]);
    assert.equal(okta.appGroups.length, okta.groups.length);
  });

  it("adds the groups claim once", async () => {
    const okta = fakeOkta();
    await provisionOkta(org, options(okta.fetchImpl));
    assert.equal(okta.claims.filter((c) => c.name === "groups").length, 1);
    const withClaim = fakeOkta({ claims: [{ name: "groups" }] });
    await provisionOkta(org, options(withClaim.fetchImpl));
    assert.equal(withClaim.claims.length, 1);
  });

  it("does not recreate groups or users that already exist", async () => {
    const okta = fakeOkta();
    await provisionOkta(org, options(okta.fetchImpl));
    okta.apps.length = 0;
    const before = { groups: okta.groups.length, users: okta.users.length };
    await provisionOkta(org, options(okta.fetchImpl));
    assert.deepEqual({ groups: okta.groups.length, users: okta.users.length }, before);
  });

  it("refuses to run when the app already exists", async () => {
    const okta = fakeOkta({ apps: [{ id: "a0", label: "bae6-chat" }] });
    await assert.rejects(provisionOkta(org, options(okta.fetchImpl)), /already exists/);
  });

  it("fails loudly when okta rejects a call", async () => {
    const failing = (async () =>
      new Response("E0000011 Invalid token", { status: 401 })) as unknown as typeof fetch;
    await assert.rejects(provisionOkta(org, options(failing)), /401 E0000011/);
  });

  it("refuses a non-https org url", async () => {
    const okta = fakeOkta();
    await assert.rejects(
      provisionOkta(org, { ...options(okta.fetchImpl), orgUrl: "http://dev-1.okta.com" }),
      /bare https origin/,
    );
    assert.deepEqual(okta.calls, []);
  });
});
