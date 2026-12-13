import type { Org } from "./types.ts";

export type Tuple = { user: string; relation: string; object: string };

export const FGA_KINDS: Record<
  string,
  { type: string; relation: string; check: string; unitAction: string }
> = {
  model: { type: "model", relation: "invoker", check: "can_invoke", unitAction: "model_invoke" },
  document: {
    type: "document",
    relation: "reader",
    check: "can_read",
    unitAction: "document_read",
  },
  dataset: {
    type: "dataset",
    relation: "querier",
    check: "can_query",
    unitAction: "dataset_query",
  },
  mcp_server: {
    type: "mcp_server",
    relation: "user",
    check: "can_use",
    unitAction: "mcp_server_use",
  },
  agent: {
    type: "agent_definition",
    relation: "runner",
    check: "can_run",
    unitAction: "agent_run",
  },
};

export type Seed = { tuples: Tuple[]; skipped: string[] };

const typeOf = (id: string): string => id.slice(0, id.indexOf(":"));
const nameOf = (id: string): string => id.slice(id.indexOf(":") + 1);

export function buildTuples(org: Org, principal: (personaId: string) => string): Seed {
  const tuples: Tuple[] = [];
  const skipped: string[] = [];
  const add = (user: string, relation: string, object: string) =>
    tuples.push({ user, relation, object });
  const unit = (id: string) => `org_unit:${id}`;
  const group = (id: string) => `group:${id}#member`;
  const active = org.personas.filter((p) => p.status === "active");
  const root = org.units.find((u) => u.parent === undefined);
  if (!root) throw new Error("org has no root unit");

  for (const u of org.units) {
    if (u.parent) add(unit(u.parent), "parent", unit(u.id));
  }
  add("user:*", "is_root", unit(root.id));

  for (const cap of org.capabilities) add("user:*", `${cap}_ceiling`, unit(root.id));
  for (const c of org.ceilings) {
    for (const cap of c.capabilities) add("user:*", `${cap}_ceiling`, unit(c.unit));
  }

  const roles = new Map(org.roles.map((r) => [r.id, r.capabilities]));
  const activeIds = new Set(active.map((p) => p.id));
  for (const a of org.admins) {
    if (!activeIds.has(a.persona)) continue;
    for (const cap of roles.get(a.role) ?? []) {
      add(principal(a.persona), `${cap}_grant`, unit(a.unit));
    }
  }

  for (const p of active) {
    add(principal(p.id), "placed", unit(p.unit));
    for (const g of new Set([p.unit, ...p.groups])) add(principal(p.id), "member", `group:${g}`);
  }

  const seeded = (type: string) => FGA_KINDS[type] !== undefined;
  const unitActions = new Set(
    org.resources.filter((r) => seeded(r.type)).map((r) => FGA_KINDS[r.type]?.unitAction),
  );
  for (const u of org.units) {
    for (const action of unitActions) add("user:*", `${action}_allowlist`, unit(u.id));
  }

  for (const g of org.guardrails) {
    for (const action of g.actions) {
      const kind = FGA_KINDS[typeOf(action)];
      if (!kind) {
        skipped.push(`guardrail ${g.id}: ${action}`);
        continue;
      }
      for (const subject of g.groups) {
        add(group(subject), `${kind.unitAction}_blocklist`, unit(g.unit));
      }
    }
  }

  for (const r of org.resources) {
    const kind = FGA_KINDS[r.type];
    if (!kind) {
      skipped.push(`resource ${r.id}`);
      continue;
    }
    add(unit(r.unit), "unit", `${kind.type}:${nameOf(r.id)}`);
  }
  for (const g of org.grants) {
    const kind = FGA_KINDS[typeOf(g.resource)];
    if (!kind) continue;
    add(group(g.group), kind.relation, `${kind.type}:${nameOf(g.resource)}`);
  }

  return { tuples, skipped };
}
