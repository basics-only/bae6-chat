import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadOrg, personaIdentities, personaIdentity } from "./index.ts";

describe("persona identity", () => {
  const org = loadOrg();

  it("is stable for a persona and differs between personas and tenants", () => {
    const a = personaIdentity("larkspur", "gabe-lindqvist");
    assert.deepEqual(a, personaIdentity("larkspur", "gabe-lindqvist"));
    assert.notEqual(a.principalId, personaIdentity("larkspur", "other").principalId);
    assert.notEqual(a.principalId, personaIdentity("elsewhere", "gabe-lindqvist").principalId);
  });

  it("produces ids in the formats authn's schema accepts", () => {
    for (const i of personaIdentities(org)) {
      assert.match(i.principalId, /^prn_[0-9a-f]{32}$/);
      assert.match(i.identityId, /^xid_[0-9a-f]{32}$/);
      assert.match(i.subject, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    }
  });

  it("marks only active personas active", () => {
    const inactive = personaIdentities(org)
      .filter((i) => !i.active)
      .map((i) => i.persona);
    assert.deepEqual(
      inactive,
      org.personas.filter((p) => p.status !== "active").map((p) => p.id),
    );
  });
});
