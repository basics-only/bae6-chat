import { writeFileSync } from "node:fs";
import { loadOrg } from "./index.ts";
import { buildRealm } from "./realm.ts";

const need = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const out = need("REALM_OUT");
const realm = buildRealm(loadOrg(), {
  authnOrigin: need("AUTHN_ORIGIN"),
  clientId: need("CHAT_CLIENT_ID"),
  clientSecret: need("CHAT_CLIENT_SECRET"),
  devPassword: need("DEV_PASSWORD"),
});
writeFileSync(out, `${JSON.stringify(realm, null, 2)}\n`, { mode: 0o600 });
