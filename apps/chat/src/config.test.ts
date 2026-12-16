import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadConfig } from "./config.ts";

const env = {
  BAE6_CHAT_ORIGIN: "http://larkspur.bae6.localhost:8300",
  BAE6_AUTHN_URL: "http://larkspur.bae6.localhost:8092",
  BAE6_AI_URL: "http://localhost:8081",
  BAE6_AUTHN_CLIENT_SECRET: "secret",
};

describe("loadConfig", () => {
  it("fills in loopback-only defaults", () => {
    const config = loadConfig(env);
    assert.equal(config.host, "127.0.0.1");
    assert.equal(config.port, 8300);
    assert.equal(config.provider, "keycloak");
  });

  it("refuses to start without each required setting", () => {
    for (const name of Object.keys(env)) {
      assert.throws(() => loadConfig({ ...env, [name]: undefined }), new RegExp(name));
      assert.throws(() => loadConfig({ ...env, [name]: "" }), new RegExp(name));
    }
  });

  it("rejects a port or drain time outside its range", () => {
    assert.throws(() => loadConfig({ ...env, BAE6_CHAT_PORT: "70000" }), /BAE6_CHAT_PORT/);
    assert.throws(() => loadConfig({ ...env, BAE6_CHAT_PORT: "80x" }), /BAE6_CHAT_PORT/);
    assert.throws(() => loadConfig({ ...env, BAE6_CHAT_DRAIN_MS: "-1" }), /BAE6_CHAT_DRAIN_MS/);
  });
});
