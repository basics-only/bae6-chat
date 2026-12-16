import type { Org } from "./types.ts";

const REQUEST_TIMEOUT_MS = 10_000;
const ERROR_BODY_CHARS = 300;
const PAGE_LIMIT = 200;
const AUTH_SERVER = "default";

export type OktaOptions = {
  orgUrl: string;
  apiToken: string;
  devPassword: string;
  authnOrigin: string;
  clientLabel: string;
  fetchImpl?: typeof fetch;
};

export type OktaClient = { issuer: string; clientId: string; clientSecret: string };

type Json = Record<string, unknown>;

export async function provisionOkta(org: Org, options: OktaOptions): Promise<OktaClient> {
  const base = new URL(options.orgUrl);
  if (base.protocol !== "https:" || base.pathname !== "/" || base.search || base.hash) {
    throw new Error(`orgUrl must be a bare https origin, got ${options.orgUrl}`);
  }
  if (!options.apiToken) throw new Error("apiToken is required");
  if (!options.devPassword) throw new Error("devPassword is required");
  const redirectUri = new URL("/auth/callback/okta", options.authnOrigin);
  if (redirectUri.origin !== options.authnOrigin) {
    throw new Error(`authnOrigin must be a bare origin, got ${options.authnOrigin}`);
  }
  const fetchImpl = options.fetchImpl ?? fetch;

  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    const res = await fetchImpl(new URL(path, base), {
      method,
      headers: {
        accept: "application/json",
        authorization: `SSWS ${options.apiToken}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!res.ok) {
      const text = (await res.text()).slice(0, ERROR_BODY_CHARS);
      throw new Error(`okta ${method} ${path} failed: ${res.status} ${text}`);
    }
    return res.status === 204 ? undefined : res.json();
  }

  async function find(path: string, matches: (item: Json) => boolean): Promise<Json | undefined> {
    const items = (await call("GET", path)) as Json[];
    if (items.length >= PAGE_LIMIT) throw new Error(`okta ${path} returned a full page; narrow it`);
    return items.find(matches);
  }

  const profile = (item: Json) => item.profile as Json;
  const idOf = (item: Json) => item.id as string;

  const groupNames = [...org.units.map((u) => u.id), ...org.groups.map((g) => g.id)];
  const groupIds = new Map<string, string>();
  for (const name of groupNames) {
    const found = await find(
      `/api/v1/groups?q=${encodeURIComponent(name)}&limit=${PAGE_LIMIT}`,
      (g) => profile(g).name === name,
    );
    const group = found ?? ((await call("POST", "/api/v1/groups", { profile: { name } })) as Json);
    groupIds.set(name, idOf(group));
  }

  for (const persona of org.personas.filter((p) => p.status === "active")) {
    const search = encodeURIComponent(`profile.login eq "${persona.email}"`);
    const found = await find(
      `/api/v1/users?search=${search}&limit=${PAGE_LIMIT}`,
      (u) => profile(u).login === persona.email,
    );
    const [firstName = "", ...rest] = persona.name.split(" ");
    const user =
      found ??
      ((await call("POST", "/api/v1/users?activate=true", {
        profile: {
          firstName,
          lastName: rest.join(" "),
          email: persona.email,
          login: persona.email,
        },
        credentials: { password: { value: options.devPassword } },
      })) as Json);
    for (const name of new Set([persona.unit, ...persona.groups])) {
      await call("PUT", `/api/v1/groups/${groupIds.get(name)}/users/${idOf(user)}`);
    }
  }

  const existingApp = await find(
    `/api/v1/apps?q=${encodeURIComponent(options.clientLabel)}&limit=${PAGE_LIMIT}`,
    (a) => a.label === options.clientLabel,
  );
  if (existingApp) {
    throw new Error(
      `okta app "${options.clientLabel}" already exists; delete it so a new client secret can be issued`,
    );
  }
  const app = (await call("POST", "/api/v1/apps", {
    name: "oidc_client",
    label: options.clientLabel,
    signOnMode: "OPENID_CONNECT",
    credentials: { oauthClient: { token_endpoint_auth_method: "client_secret_basic" } },
    settings: {
      oauthClient: {
        application_type: "web",
        grant_types: ["authorization_code"],
        response_types: ["code"],
        redirect_uris: [redirectUri.href],
        post_logout_redirect_uris: [`${options.authnOrigin}/`],
      },
    },
  })) as Json;
  for (const groupId of groupIds.values()) {
    await call("PUT", `/api/v1/apps/${idOf(app)}/groups/${groupId}`, {});
  }

  const claims = (await call(
    "GET",
    `/api/v1/authorizationServers/${AUTH_SERVER}/claims`,
  )) as Json[];
  if (!claims.some((c) => c.name === "groups")) {
    await call("POST", `/api/v1/authorizationServers/${AUTH_SERVER}/claims`, {
      name: "groups",
      status: "ACTIVE",
      claimType: "IDENTITY",
      valueType: "GROUPS",
      value: ".*",
      group_filter_type: "REGEX",
      alwaysIncludeInToken: true,
      conditions: { scopes: [] },
    });
  }

  const oauthClient = (app.credentials as { oauthClient: Json }).oauthClient;
  return {
    issuer: new URL(`/oauth2/${AUTH_SERVER}`, base).href,
    clientId: oauthClient.client_id as string,
    clientSecret: oauthClient.client_secret as string,
  };
}
