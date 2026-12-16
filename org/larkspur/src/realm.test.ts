import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildRealm, loadOrg, personaIdentity } from "./index.ts";

const options = {
  authnOrigin: "http://localhost:8092",
  clientId: "bae6-chat",
  clientSecret: "0123456789abcdef-secret",
  devPassword: "dev-only",
};

describe("keycloak realm", () => {
  const org = loadOrg();
  const realm = buildRealm(org, options);

  it("registers exactly the authn callback as the redirect URI", () => {
    assert.deepEqual(realm.clients[0]?.redirectUris, [
      "http://localhost:8092/auth/callback/keycloak",
    ]);
  });

  it("is a confidential code-flow client with no password or implicit grant", () => {
    const client = realm.clients[0];
    assert.equal(client?.publicClient, false);
    assert.equal(client?.implicitFlowEnabled, false);
    assert.equal(client?.directAccessGrantsEnabled, false);
  });

  it("mirrors the unit tree as nested groups", () => {
    const find = (nodes: { name: string; subGroups: unknown[] }[], name: string) =>
      nodes.find((n) => n.name === name) as (typeof nodes)[number];
    const root = find(realm.groups, "larkspur");
    const admin = find(root.subGroups as typeof realm.groups, "administration");
    assert.deepEqual((admin.subGroups as typeof realm.groups).map((g) => g.name).sort(), [
      "finance",
      "hr",
      "it",
      "legal",
    ]);
  });

  it("creates every persona, disabling the deprovisioned one", () => {
    assert.equal(realm.users.length, org.personas.length);
    const disabled = realm.users.filter((u) => !u.enabled).map((u) => u.username);
    assert.deepEqual(
      disabled,
      org.personas.filter((p) => p.status !== "active").map((p) => p.id),
    );
  });

  it("puts a persona in its unit's nested path and its flat groups", () => {
    const user = realm.users.find((u) => u.username === "gabe-lindqvist");
    assert.deepEqual(user?.groups, ["/larkspur/engineering/cs", "/students"]);
  });

  it("pins each user's id to the subject the authn seed links", () => {
    for (const u of realm.users) {
      assert.equal(u.id, personaIdentity(org.tenant, u.username).subject);
    }
  });

  it("refuses an authn origin that carries a path", () => {
    assert.throws(
      () => buildRealm(org, { ...options, authnOrigin: "http://localhost:8092/x" }),
      /bare origin/,
    );
  });

  it("refuses a short client secret", () => {
    assert.throws(() => buildRealm(org, { ...options, clientSecret: "short" }), /at least/);
  });
});
