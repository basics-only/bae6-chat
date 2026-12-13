AUTHN_ORIGIN ?= http://localhost:8092
CHAT_CLIENT_ID ?= bae6-chat
CHAT_CLIENT_SECRET ?= larkspur-dev-client-secret
DEV_PASSWORD ?= larkspur-dev-only
KEYCLOAK_ADMIN_PASSWORD ?= larkspur-dev-admin
export AUTHN_ORIGIN CHAT_CLIENT_ID CHAT_CLIENT_SECRET DEV_PASSWORD KEYCLOAK_ADMIN_PASSWORD

REALM = deploy/keycloak/larkspur-realm.json

.PHONY: check realm keycloak
check:
	pnpm install --frozen-lockfile
	pnpm check

realm:
	REALM_OUT=$(REALM) node org/larkspur/src/write-realm.ts

keycloak: realm
	podman compose -f deploy/keycloak/compose.yaml up -d --wait

.PHONY: seed
seed:
	node org/larkspur/src/write-seed.ts
