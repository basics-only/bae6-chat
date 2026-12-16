import { writeFileSync } from "node:fs";
import { loadOrg, provisionOkta } from "./index.ts";

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const out = need("OKTA_OUT");
const client = await provisionOkta(loadOrg(), {
  orgUrl: need("OKTA_ORG_URL"),
  apiToken: need("OKTA_API_TOKEN"),
  devPassword: need("DEV_PASSWORD"),
  authnOrigin: need("AUTHN_ORIGIN"),
  clientLabel: need("CHAT_CLIENT_ID"),
});
writeFileSync(out, `${JSON.stringify(client, null, 2)}\n`, { mode: 0o600 });
console.log(`okta client ${client.clientId} written to ${out}`);
