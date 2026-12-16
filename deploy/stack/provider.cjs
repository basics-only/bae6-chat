const fs = require("node:fs");
const pg = require("pg");

const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const secretRef = "keycloak-chat-client";
fs.writeFileSync(`/secrets/${secretRef}`, need("CHAT_CLIENT_SECRET"), { mode: 0o600 });
fs.chownSync(`/secrets/${secretRef}`, 1000, 1000);

const db = new pg.Client({
  connectionString: need("BAE6_AUTHN_DATABASE_URL"),
  connectionTimeoutMillis: 5000,
  statement_timeout: 15000,
});

(async () => {
  await db.connect();
  await db.query(
    `
    ALTER TABLE provider_connections
      DROP CONSTRAINT IF EXISTS provider_connections_issuer_check,
      ADD CONSTRAINT provider_connections_issuer_check CHECK (issuer ~ '^https?://' AND length(issuer) <= 512);
    ALTER TABLE external_identities
      DROP CONSTRAINT IF EXISTS external_identities_issuer_check,
      ADD CONSTRAINT external_identities_issuer_check CHECK (issuer ~ '^https?://' AND length(issuer) <= 512)`,
  );
  await db.query(
    `INSERT INTO provider_connections
       (tenant_id, id, kind, issuer, client_id, client_secret_ref, jit_provisioning, group_claim, display_name)
     VALUES ('larkspur', 'keycloak', 'oidc', $1, $2, $3, true, 'groups', 'Larkspur sign-in')
     ON CONFLICT (tenant_id, id) DO UPDATE SET
       issuer = EXCLUDED.issuer, client_id = EXCLUDED.client_id,
       client_secret_ref = EXCLUDED.client_secret_ref, jit_provisioning = true,
       group_claim = EXCLUDED.group_claim, display_name = EXCLUDED.display_name,
       status = 'active', updated_at = now()`,
    [need("KEYCLOAK_ISSUER"), need("CHAT_CLIENT_ID"), secretRef],
  );
  for (const p of JSON.parse(fs.readFileSync("/seed/identities.json", "utf8"))) {
    const created = await db.query(
      `INSERT INTO principals (id, tenant_id, type, status) VALUES ($1, 'larkspur', 'user', $2)
       ON CONFLICT DO NOTHING RETURNING id`,
      [p.principalId, p.active ? "active" : "disabled"],
    );
    if (created.rowCount === 0) continue;
    await db.query(
      `INSERT INTO external_identities
         (id, tenant_id, principal_id, provider_connection_id, issuer, subject, last_verified_at)
       VALUES ($1, 'larkspur', $2, 'keycloak', $3, $4, now())`,
      [p.identityId, p.principalId, need("KEYCLOAK_ISSUER"), p.subject],
    );
    await db.query(
      `INSERT INTO principal_events (tenant_id, principal_id, type, actor, detail)
       VALUES ('larkspur', $1, 'created', 'seed:larkspur', $2)`,
      [p.principalId, { externalIdentityId: p.identityId }],
    );
  }
  await db.end();
})().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
