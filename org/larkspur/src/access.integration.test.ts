import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ACTIONS, buildTuples, FGA_KINDS, loadOrg, type Org, writeTuples } from "./index.ts";

const apiUrl = process.env.OPENFGA_URL;
const storeId = process.env.OPENFGA_STORE_ID;
const skip = apiUrl && storeId ? false : "set OPENFGA_URL and OPENFGA_STORE_ID (tenant.fga loaded)";

const org: Org = loadOrg();
const principal = (id: string) => `user:${id}`;

const unitChain = (unit: string): string[] => {
  const chain: string[] = [];
  for (let at: string | undefined = unit; at; at = org.units.find((u) => u.id === at)?.parent) {
    chain.push(at);
  }
  return chain;
};

const expected = (personaId: string, resourceId: string): boolean => {
  const persona = org.personas.find((p) => p.id === personaId);
  const resource = org.resources.find((r) => r.id === resourceId);
  if (!persona || !resource || persona.status !== "active") return false;
  const subjects = new Set([persona.unit, ...persona.groups]);
  const action = `${resource.type}:${ACTIONS[resource.type]?.[0]}`;
  const granted = org.grants.some(
    (g) => g.resource === resource.id && g.action === action && subjects.has(g.group),
  );
  const chain = unitChain(resource.unit);
  const blocked = org.guardrails.some(
    (g) =>
      chain.includes(g.unit) &&
      g.actions.includes(action) &&
      g.groups.some((group) => subjects.has(group)),
  );
  return granted && !blocked;
};

const allowed = async (personaId: string, resourceId: string): Promise<boolean> => {
  const resource = org.resources.find((r) => r.id === resourceId);
  const kind = FGA_KINDS[resource?.type ?? ""];
  if (!resource || !kind) throw new Error(`no fga kind for ${resourceId}`);
  const res = await fetch(`${apiUrl}/stores/${storeId}/check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      tuple_key: {
        user: principal(personaId),
        relation: kind.check,
        object: `${kind.type}:${resourceId.slice(resourceId.indexOf(":") + 1)}`,
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`check ${personaId} ${resourceId}: ${res.status}`);
  return ((await res.json()) as { allowed: boolean }).allowed;
};

const seeded = org.resources.filter((r) => FGA_KINDS[r.type]);

describe("seeded bae6 access", { skip }, () => {
  it("matches org.json for every persona and resource", async () => {
    await writeTuples(apiUrl as string, storeId as string, buildTuples(org, principal).tuples);
    const wrong: string[] = [];
    let allows = 0;
    for (const persona of org.personas) {
      for (const resource of seeded) {
        const want = expected(persona.id, resource.id);
        const got = await allowed(persona.id, resource.id);
        if (want) allows++;
        if (want !== got) wrong.push(`${persona.id} ${resource.id}: want ${want}, got ${got}`);
      }
    }
    assert.deepEqual(wrong, []);
    assert.ok(allows > 30, `matrix only had ${allows} allows`);
  });

  it("applies the guardrails over a group grant", async () => {
    assert.equal(await allowed("clara-ibsen", "model:general-llm"), false);
    assert.equal(await allowed("clara-ibsen", "model:private-clinical"), true);
    assert.equal(await allowed("lena-voss", "agent:helpdesk-agent"), false);
    assert.equal(await allowed("ivan-petrov", "agent:helpdesk-agent"), true);
    assert.equal(await allowed("uma-castillo", "document:hr-policies"), false);
    assert.equal(await allowed("hana-brandt", "document:hr-policies"), true);
  });

  it("denies the deprovisioned persona everything", async () => {
    for (const resource of seeded) {
      assert.equal(await allowed("dmitri-volkov", resource.id), false, resource.id);
    }
  });
});
