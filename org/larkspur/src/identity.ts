import { createHash } from "node:crypto";
import type { Org } from "./types.ts";

export type PersonaIdentity = {
  persona: string;
  subject: string;
  principalId: string;
  identityId: string;
  active: boolean;
};

export function personaIdentity(
  tenant: string,
  personaId: string,
  status = "active",
): PersonaIdentity {
  const h = createHash("sha256").update(`${tenant}:${personaId}`).digest("hex");
  return {
    persona: personaId,
    subject: [
      h.slice(0, 8),
      h.slice(8, 12),
      h.slice(12, 16),
      h.slice(16, 20),
      h.slice(20, 32),
    ].join("-"),
    principalId: `prn_${h.slice(0, 32)}`,
    identityId: `xid_${h.slice(32, 64)}`,
    active: status === "active",
  };
}

export function personaIdentities(org: Org): PersonaIdentity[] {
  return org.personas.map((p) => personaIdentity(org.tenant, p.id, p.status));
}
