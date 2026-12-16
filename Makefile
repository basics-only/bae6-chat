AUTHN_ORIGIN ?= http://larkspur.bae6.localhost:8092
CHAT_CLIENT_ID ?= bae6-chat
CHAT_CLIENT_SECRET ?= larkspur-dev-client-secret-0123456789
DEV_PASSWORD ?= larkspur-dev-only
KEYCLOAK_ADMIN_PASSWORD ?= larkspur-dev-admin
CHAT_DIR = $(CURDIR)
export AUTHN_ORIGIN CHAT_CLIENT_ID CHAT_CLIENT_SECRET DEV_PASSWORD KEYCLOAK_ADMIN_PASSWORD CHAT_DIR

REALM = deploy/keycloak/larkspur-realm.json

.PHONY: check realm
check:
	pnpm install --frozen-lockfile
	pnpm check

realm:
	REALM_OUT=$(REALM) node org/larkspur/src/write-realm.ts
	IDENTITIES_OUT=deploy/stack/identities.json node org/larkspur/src/write-identities.ts

BAE6_DIR ?= $(HOME)/dev/bae6/bae6-identity
BAE6_ENV = $(BAE6_DIR)/deploy/.env
BAE6_STACK = podman compose -p bae6-chat -f $(BAE6_DIR)/deploy/compose.yaml --profile authn --profile authz -f $(CURDIR)/deploy/stack/compose.yaml
BAE6_TENANT = -f $(BAE6_DIR)/deploy/compose/authz-tenant.yaml

.PHONY: up tenant down
up: realm
	$(BAE6_STACK) up -d --wait postgres
	$(BAE6_STACK) exec -T postgres sh /docker-entrypoint-initdb.d/init.sh
	grep -qs '^BAE6_TENANT_STORE_ID=' $(BAE6_ENV) || $(MAKE) tenant
	$(BAE6_STACK) $(BAE6_TENANT) up --build -d --wait authn authz-api keycloak mock-mcp
	$(BAE6_STACK) $(BAE6_TENANT) run --rm --no-deps larkspur-seed

tenant:
	pnpm --dir $(BAE6_DIR) install --frozen-lockfile
	$(BAE6_STACK) up -d openfga
	for i in $$(seq 30); do curl -sf http://127.0.0.1:8180/healthz >/dev/null && break; sleep 1; done
	OPENFGA_API_URL=http://127.0.0.1:8180 pnpm --dir $(BAE6_DIR) --silent --filter @bae6/authz-scripts model bootstrap-tenant --organization larkspur > $(BAE6_ENV).tenant
	echo BAE6_TENANT_ORGANIZATION=larkspur >> $(BAE6_ENV).tenant
	cat $(BAE6_ENV).tenant >> $(BAE6_ENV)
	rm $(BAE6_ENV).tenant

down:
	$(BAE6_STACK) $(BAE6_TENANT) down

.PHONY: seed
seed:
	OPENFGA_URL=http://127.0.0.1:8180 OPENFGA_STORE_ID=$$(sed -n 's/^BAE6_TENANT_STORE_ID=//p' $(BAE6_ENV)) node org/larkspur/src/write-seed.ts

.PHONY: okta-provision okta
okta-provision:
	OKTA_OUT=deploy/stack/okta.json node org/larkspur/src/write-okta.ts

okta: okta-provision
	$(BAE6_STACK) --profile okta $(BAE6_TENANT) run --rm --no-deps okta-seed
