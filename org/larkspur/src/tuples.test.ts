import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTuples, loadOrg, type Tuple } from "./index.ts";

const stand = (id: string) => `user:${id}`;
const has = (tuples: Tuple[], user: string, relation: string, object: string) =>
  tuples.some((t) => t.user === user && t.relation === relation && t.object === object);

describe("larkspur tuples", () => {
  const org = loadOrg();
  const { tuples, skipped } = buildTuples(org, stand);

  it("builds the unit tree under a single root", () => {
    assert.ok(has(tuples, "org_unit:larkspur", "parent", "org_unit:administration"));
    assert.ok(has(tuples, "org_unit:administration", "parent", "org_unit:finance"));
    assert.equal(tuples.filter((t) => t.relation === "is_root").length, 1);
  });

  it("gives the deprovisioned persona no tuples at all", () => {
    assert.deepEqual(
      tuples.filter((t) => t.user === "user:dmitri-volkov"),
      [],
    );
  });

  it("grants admin capabilities only at the admin's unit", () => {
    assert.ok(has(tuples, "user:hana-brandt", "access_admin_grant", "org_unit:hr"));
    assert.ok(
      !tuples.some((t) => t.user === "user:hana-brandt" && t.relation === "settings_admin_grant"),
    );
  });

  it("blocks a guardrail's groups at the guardrail's unit", () => {
    assert.ok(has(tuples, "group:legal#member", "agent_run_blocklist", "org_unit:larkspur"));
    assert.ok(
      has(tuples, "group:students#member", "document_read_blocklist", "org_unit:administration"),
    );
  });

  it("reports skills as skipped instead of dropping them silently", () => {
    assert.ok(skipped.includes("resource skill:summarize-policy"));
    assert.ok(!tuples.some((t) => t.object.startsWith("skill:")));
  });

  it("refuses to build when a principal cannot be resolved", () => {
    assert.throws(
      () =>
        buildTuples(org, () => {
          throw new Error("no principal");
        }),
      /no principal/,
    );
  });
});
