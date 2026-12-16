import { writeFileSync } from "node:fs";
import { loadOrg, personaIdentities } from "./index.ts";

const out = process.env.IDENTITIES_OUT;
if (!out) throw new Error("IDENTITIES_OUT is required");
writeFileSync(out, `${JSON.stringify(personaIdentities(loadOrg()), null, 2)}\n`);
