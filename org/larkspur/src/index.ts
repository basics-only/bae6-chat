import raw from "../org.json" with { type: "json" };
import type { Org } from "./types.ts";
import { orgProblems } from "./validate.ts";

export * from "./types.ts";
export * from "./validate.ts";

const org: Org = raw;

export function loadOrg(): Org {
  const problems = orgProblems(org);
  if (problems.length > 0) throw new Error(`invalid org.json:\n${problems.join("\n")}`);
  return org;
}
export * from "./corpus.ts";
export * from "./identity.ts";
export * from "./okta.ts";
export * from "./realm.ts";
export * from "./seed.ts";
export * from "./tuples.ts";
