import type { Org } from "./types.ts";

export const MAX_DEPTH = 8;
export const PERSONA_STATUSES = ["active", "deprovisioned"];

// skill has no bae6 resource type yet (upstream U3), so the seed skips it.
export const ACTIONS: Record<string, string[]> = {
  model: ["invoke"],
  document: ["read"],
  dataset: ["query"],
  mcp_server: ["use"],
  agent: ["run"],
  skill: ["use"],
};

export const isAction = (action: string): boolean => {
  const [type, verb] = action.split(":");
  return ACTIONS[type as string]?.includes(verb as string) ?? false;
};

export function orgProblems(org: Org): string[] {
  const problems: string[] = [];
  const unitIds = new Set(org.units.map((u) => u.id));
  const groupIds = new Set(org.groups.map((g) => g.id));
  const subjects = new Set([...unitIds, ...groupIds]);
  const personaIds = new Set(org.personas.map((p) => p.id));
  const resources = new Map(org.resources.map((r) => [r.id, r]));
  const capabilities = new Set(org.capabilities);
  const roles = new Map(org.roles.map((r) => [r.id, r]));
  const ceilings = new Map(org.ceilings.map((c) => [c.unit, new Set(c.capabilities)]));
  const parentOf = new Map(org.units.map((u) => [u.id, u.parent]));

  const duplicates = (label: string, ids: string[]) => {
    for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) {
      problems.push(`duplicate ${label} id ${id}`);
    }
  };
  duplicates("unit/group", [...org.units.map((u) => u.id), ...org.groups.map((g) => g.id)]);
  duplicates(
    "persona",
    org.personas.map((p) => p.id),
  );
  duplicates(
    "persona email",
    org.personas.map((p) => p.email),
  );
  duplicates(
    "role",
    org.roles.map((r) => r.id),
  );
  duplicates(
    "resource",
    org.resources.map((r) => r.id),
  );
  duplicates(
    "guardrail",
    org.guardrails.map((g) => g.id),
  );
  duplicates(
    "ceiling unit",
    org.ceilings.map((c) => c.unit),
  );

  const roots = org.units.filter((u) => u.parent === undefined);
  if (roots.length !== 1) problems.push(`expected exactly one root unit, found ${roots.length}`);
  const root = roots[0]?.id;
  for (const unit of org.units) {
    let depth = 1;
    for (let at = unit.parent; at !== undefined; at = parentOf.get(at)) {
      if (!unitIds.has(at)) {
        problems.push(`unit ${unit.id} has unknown ancestor ${at}`);
        break;
      }
      if (++depth > MAX_DEPTH) {
        problems.push(`unit ${unit.id} is deeper than ${MAX_DEPTH} or in a cycle`);
        break;
      }
    }
  }

  const unknown = (label: string, owner: string, id: string, known: Set<string>) => {
    if (!known.has(id)) problems.push(`${label} ${owner} references unknown ${id}`);
  };
  const checkAction = (owner: string, action: string, resourceId: string) => {
    const resource = resources.get(resourceId);
    if (!resource) return problems.push(`${owner} targets unknown resource ${resourceId}`);
    const [type, verb] = action.split(":");
    if (type !== resource.type || !ACTIONS[type]?.includes(verb as string)) {
      problems.push(`${owner}: ${action} does not apply to ${resourceId}`);
    }
  };

  for (const role of org.roles) {
    for (const c of role.capabilities) unknown("role", role.id, c, capabilities);
  }
  for (const p of org.personas) {
    unknown("persona", p.id, p.unit, unitIds);
    for (const g of p.groups) unknown("persona", p.id, g, groupIds);
    if (!PERSONA_STATUSES.includes(p.status))
      problems.push(`persona ${p.id} has status ${p.status}`);
  }
  for (const c of org.ceilings) {
    unknown("ceiling", c.unit, c.unit, unitIds);
    if (c.unit === root) problems.push("the root unit has no ceiling");
    for (const cap of c.capabilities) unknown("ceiling", c.unit, cap, capabilities);
    const parentCeiling = ceilings.get(parentOf.get(c.unit) as string);
    for (const cap of c.capabilities) {
      if (parentCeiling && !parentCeiling.has(cap)) {
        problems.push(`ceiling ${c.unit} raises ${cap} above its parent's ceiling`);
      }
    }
  }
  for (const a of org.admins) {
    unknown("admin", a.persona, a.persona, personaIds);
    unknown("admin", a.persona, a.unit, unitIds);
    const role = roles.get(a.role);
    if (!role) problems.push(`admin ${a.persona} has unknown role ${a.role}`);
    else if (a.unit !== root) {
      for (const cap of role.capabilities) {
        if (!ceilings.get(a.unit)?.has(cap)) {
          problems.push(`admin ${a.persona} holds ${cap} above the ceiling of ${a.unit}`);
        }
      }
    }
  }
  for (const r of org.resources) {
    unknown("resource", r.id, r.unit, unitIds);
    if (!r.id.startsWith(`${r.type}:`) || !ACTIONS[r.type]) {
      problems.push(`resource ${r.id} does not match type ${r.type}`);
    }
  }
  for (const g of org.grants) {
    unknown("grant", g.resource, g.group, subjects);
    checkAction(`grant ${g.group}`, g.action, g.resource);
  }
  for (const g of org.guardrails) {
    unknown("guardrail", g.id, g.unit, unitIds);
    for (const group of g.groups) unknown("guardrail", g.id, group, subjects);
    for (const action of g.actions) {
      if (!isAction(action)) problems.push(`guardrail ${g.id} has unknown action ${action}`);
    }
  }
  return problems;
}
