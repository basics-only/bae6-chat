import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { loadOrg, type Org, orgProblems } from "./index.ts";

const broken = (change: (org: Org) => void): string[] => {
  const copy = structuredClone(loadOrg());
  change(copy);
  return orgProblems(copy);
};

describe("larkspur org.json", () => {
  it("has no referential or structural problems", () => {
    assert.deepEqual(orgProblems(loadOrg()), []);
  });

  it("covers the personas the access matrix needs", () => {
    const { personas } = loadOrg();
    assert.ok(personas.length >= 15);
    assert.equal(personas.filter((p) => p.status === "deprovisioned").length, 1);
    assert.equal(personas.filter((p) => p.external).length, 1);
    for (const group of ["students", "faculty", "staff", "contractors"]) {
      assert.ok(
        personas.some((p) => p.groups.includes(group)),
        group,
      );
    }
    for (const unit of ["legal", "clinical-research"]) {
      assert.ok(
        personas.some((p) => p.unit === unit),
        unit,
      );
    }
  });
});

describe("orgProblems catches", () => {
  it("a persona in an unknown unit", () => {
    const problems = broken((org) => {
      (org.personas[0] as Org["personas"][number]).unit = "nowhere";
    });
    assert.match(problems.join(), /unknown nowhere/);
  });

  it("a duplicate id", () => {
    const problems = broken((org) => {
      org.personas.push(structuredClone(org.personas[0] as Org["personas"][number]));
    });
    assert.match(problems.join(), /duplicate persona id/);
  });

  it("a grant that targets an unknown resource", () => {
    const problems = broken((org) => {
      org.grants.push({ group: "staff", action: "model:invoke", resource: "model:ghost" });
    });
    assert.match(problems.join(), /unknown resource model:ghost/);
  });

  it("a grant whose action does not fit the resource type", () => {
    const problems = broken((org) => {
      org.grants.push({ group: "staff", action: "document:read", resource: "model:general-llm" });
    });
    assert.match(problems.join(), /does not apply/);
  });

  it("an admin holding more than the unit's ceiling", () => {
    const problems = broken((org) => {
      org.admins.push({ persona: "lucia-ferrer", unit: "library", role: "root-admin" });
    });
    assert.match(problems.join(), /above the ceiling of library/);
  });

  it("a child ceiling that exceeds its parent's", () => {
    const problems = broken((org) => {
      const cs = org.ceilings.find((c) => c.unit === "cs") as Org["ceilings"][number];
      cs.capabilities.push("settings_admin");
      const parent = org.ceilings.find((c) => c.unit === "engineering") as Org["ceilings"][number];
      parent.capabilities = ["access_admin"];
    });
    assert.match(problems.join(), /ceiling cs raises settings_admin/);
  });

  it("a tree with two roots", () => {
    const problems = broken((org) => {
      delete (org.units[1] as Org["units"][number]).parent;
    });
    assert.match(problems.join(), /exactly one root/);
  });

  it("a unit cycle", () => {
    const problems = broken((org) => {
      (org.units[0] as Org["units"][number]).parent = "hr";
    });
    assert.match(problems.join(), /deeper than|exactly one root/);
  });

  it("a guardrail that names an unknown group", () => {
    const problems = broken((org) => {
      (org.guardrails[0] as Org["guardrails"][number]).groups = ["nobody"];
    });
    assert.match(problems.join(), /unknown nobody/);
  });

  it("a guardrail with an action no resource type supports", () => {
    const problems = broken((org) => {
      (org.guardrails[0] as Org["guardrails"][number]).actions = ["model:read"];
    });
    assert.match(problems.join(), /unknown action model:read/);
  });
});
