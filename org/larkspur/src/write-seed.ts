import { personaIdentity } from "./identity.ts";
import { loadOrg } from "./index.ts";
import { writeTuples } from "./seed.ts";
import { buildTuples } from "./tuples.ts";

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const org = loadOrg();
const { tuples, skipped } = buildTuples(
  org,
  (personaId) => personaIdentity(org.tenant, personaId).principalId,
);
await writeTuples(need("OPENFGA_URL"), need("OPENFGA_STORE_ID"), tuples);
console.log(`wrote ${tuples.length} tuples`);
for (const s of skipped) console.log(`skipped ${s}`);
