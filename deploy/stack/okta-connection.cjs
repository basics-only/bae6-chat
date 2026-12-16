const fs = require("node:fs");
const pg = require("pg");

const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const client = JSON.parse(fs.readFileSync("/seed/okta.json", "utf8"));
for (const key of ["issuer", "clientId", "clientSecret"]) {
  if (!client[key]) throw new Error(`/seed/okta.json is missing ${key}`);
}

const secretRef = "okta-chat-client";
fs.writeFileSync(`/secrets/${secretRef}`, client.clientSecret, { mode: 0o600 });
fs.chownSync(`/secrets/${secretRef}`, 1000, 1000);

const db = new pg.Client({
  connectionString: need("BAE6_AUTHN_DATABASE_URL"),
  connectionTimeoutMillis: 5000,
  statement_timeout: 15000,
});

(async () => {
  await db.connect();
  await db.query(
    `INSERT INTO provider_connections
       (tenant_id, id, kind, issuer, client_id, client_secret_ref, jit_provisioning, group_claim, display_name)
     VALUES ('larkspur', 'okta', 'okta', $1, $2, $3, true, 'groups', 'Larkspur Okta sign-in')
     ON CONFLICT (tenant_id, id) DO UPDATE SET
       issuer = EXCLUDED.issuer, client_id = EXCLUDED.client_id,
       client_secret_ref = EXCLUDED.client_secret_ref, jit_provisioning = true,
       group_claim = EXCLUDED.group_claim, display_name = EXCLUDED.display_name,
       status = 'active', updated_at = now()`,
    [client.issuer, client.clientId, secretRef],
  );
  await db.end();
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
