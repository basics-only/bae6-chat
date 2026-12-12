# 0002 Keycloak by default, Okta optional, both through authn

Status: accepted

## Decision
Larkspur signs in through Keycloak, run in podman with a realm generated from `org/larkspur/org.json`, using authn's generic `oidc` connection with `groupClaim: groups`. Okta is an optional profile provisioned from the same `org.json`, exercising authn's Okta adapter. bae6-chat never talks to an IdP directly.

## Why
Keycloak reproduces offline with no account. Okta proves the vendor adapter and feeds bae6 live tests. Routing both through authn keeps one session and token-exchange path.

## Consequences
- The server holds only an authn session and exchanges it for audience-bound tokens.
- IdP differences stay in seed and provisioning scripts, not in package code.
