export type Config = {
  host: string;
  port: number;
  origin: string;
  authnUrl: string;
  aiUrl: string;
  clientSecret: string;
  provider: string;
  drainMs: number;
  dbPath: string;
};

type Env = Record<string, string | undefined>;

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function integer(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`${name} must be an integer from ${min} to ${max}`);
  return value;
}

export function loadConfig(env: Env): Config {
  return {
    host: env.BAE6_CHAT_HOST ?? "127.0.0.1",
    port: integer(env, "BAE6_CHAT_PORT", 8300, 0, 65535),
    origin: required(env, "BAE6_CHAT_ORIGIN"),
    authnUrl: required(env, "BAE6_AUTHN_URL"),
    aiUrl: required(env, "BAE6_AI_URL"),
    clientSecret: required(env, "BAE6_AUTHN_CLIENT_SECRET"),
    provider: env.BAE6_CHAT_PROVIDER ?? "keycloak",
    drainMs: integer(env, "BAE6_CHAT_DRAIN_MS", 10_000, 0, 60_000),
    dbPath: env.BAE6_CHAT_DB ?? ":memory:",
  };
}
