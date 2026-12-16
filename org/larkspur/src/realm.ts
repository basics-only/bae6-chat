import { personaIdentity } from "./identity.ts";
import type { Org } from "./types.ts";

export type RealmOptions = {
  authnOrigin: string;
  clientId: string;
  clientSecret: string;
  devPassword: string;
};

type GroupNode = { name: string; path: string; subGroups: GroupNode[] };

const MIN_SECRET_CHARS = 16;

function unitTree(org: Org, parent: string | undefined, prefix: string): GroupNode[] {
  return org.units
    .filter((u) => u.parent === parent)
    .map((u) => {
      const path = `${prefix}/${u.id}`;
      return { name: u.id, path, subGroups: unitTree(org, u.id, path) };
    });
}

function unitPaths(org: Org): Map<string, string> {
  const paths = new Map<string, string>();
  const walk = (nodes: GroupNode[]) => {
    for (const n of nodes) {
      paths.set(n.name, n.path);
      walk(n.subGroups);
    }
  };
  walk(unitTree(org, undefined, ""));
  return paths;
}

export function buildRealm(org: Org, options: RealmOptions) {
  const redirect = new URL("/auth/callback/keycloak", options.authnOrigin);
  if (redirect.origin !== options.authnOrigin) {
    throw new Error(`authnOrigin must be a bare origin, got ${options.authnOrigin}`);
  }
  if (options.clientSecret.length < MIN_SECRET_CHARS) {
    throw new Error(`clientSecret must be at least ${MIN_SECRET_CHARS} characters`);
  }
  if (!options.devPassword) throw new Error("devPassword is required");

  const paths = unitPaths(org);
  const pathOf = (unit: string): string => {
    const path = paths.get(unit);
    if (!path) throw new Error(`unknown unit ${unit}`);
    return path;
  };

  return {
    realm: org.tenant,
    displayName: org.name,
    enabled: true,
    sslRequired: "external",
    registrationAllowed: false,
    bruteForceProtected: true,
    groups: [
      ...unitTree(org, undefined, "").map(stripPaths),
      ...org.groups.map((g) => ({ name: g.id, subGroups: [] })),
    ],
    clients: [
      {
        clientId: options.clientId,
        protocol: "openid-connect",
        publicClient: false,
        secret: options.clientSecret,
        standardFlowEnabled: true,
        implicitFlowEnabled: false,
        directAccessGrantsEnabled: false,
        serviceAccountsEnabled: false,
        redirectUris: [redirect.href],
        webOrigins: [],
        attributes: {
          "pkce.code.challenge.method": "S256",
          "post.logout.redirect.uris": `${options.authnOrigin}/`,
        },
        defaultClientScopes: ["openid", "profile", "email"],
        protocolMappers: [
          {
            name: "groups",
            protocol: "openid-connect",
            protocolMapper: "oidc-group-membership-mapper",
            config: {
              "claim.name": "groups",
              "full.path": "false",
              "id.token.claim": "true",
              "access.token.claim": "true",
              "userinfo.token.claim": "true",
            },
          },
        ],
      },
    ],
    users: org.personas.map((p) => {
      const [firstName = "", ...rest] = p.name.split(" ");
      return {
        id: personaIdentity(org.tenant, p.id).subject,
        username: p.id,
        email: p.email,
        emailVerified: true,
        firstName,
        lastName: rest.join(" "),
        enabled: p.status === "active",
        credentials: [{ type: "password", value: options.devPassword, temporary: false }],
        groups: [pathOf(p.unit), ...p.groups.map((g) => `/${g}`)],
      };
    }),
  };
}

function stripPaths(node: GroupNode): { name: string; subGroups: unknown[] } {
  return { name: node.name, subGroups: node.subGroups.map(stripPaths) };
}
