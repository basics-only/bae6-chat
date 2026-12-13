export type Unit = { id: string; name: string; kind: string; parent?: string };
export type Group = { id: string; name: string };
export type Role = { id: string; capabilities: string[] };
export type Persona = {
  id: string;
  name: string;
  email: string;
  unit: string;
  groups: string[];
  status: string;
  external?: boolean;
};
export type Admin = { persona: string; unit: string; role: string };
export type Ceiling = { unit: string; capabilities: string[] };
export type Resource = {
  id: string;
  type: string;
  unit: string;
  name: string;
  external?: boolean;
};
/** An exclusion: members of `groups` may not perform `action` on `resources`, in the whole tenant below `unit`. */
export type Guardrail = {
  id: string;
  unit: string;
  groups: string[];
  action: string;
  resources: string[];
};
export type Grant = { group: string; action: string; resource: string };

export type Org = {
  tenant: string;
  name: string;
  capabilities: string[];
  roles: Role[];
  units: Unit[];
  groups: Group[];
  personas: Persona[];
  admins: Admin[];
  ceilings: Ceiling[];
  resources: Resource[];
  guardrails: Guardrail[];
  grants: Grant[];
};
