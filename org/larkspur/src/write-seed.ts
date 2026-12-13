import { readFileSync } from "node:fs";
import { loadOrg } from "./index.ts";
import { writeTuples } from "./seed.ts";
import { buildTuples } from "./tuples.ts";

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const principals: Record<string, string> = JSON.parse(
  readFileSync(need("PRINCIPALS_FILE"), "utf8"),
);
const { tuples, skipped } = buildTuples(loadOrg(), (personaId) => {
  const id = principals[personaId];
  if (!id) throw new Error(`PRINCIPALS_FILE has no principal for ${personaId}`);
  return id;
});
await writeTuples(need("OPENFGA_URL"), need("OPENFGA_STORE_ID"), tuples);
console.log(`wrote ${tuples.length} tuples`);
for (const s of skipped) console.log(`skipped ${s}`);
