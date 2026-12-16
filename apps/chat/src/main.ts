import { createChat, createSession, createSqliteStore } from "@bae6-chat/server";
import { createApp } from "./app.ts";
import { loadAssets } from "./assets.ts";
import { createBridge } from "./bridge.ts";
import { loadConfig } from "./config.ts";
import { serve } from "./server.ts";

const config = loadConfig(process.env);
const session = createSession({
  authnUrl: config.authnUrl,
  origin: config.origin,
  clientSecret: config.clientSecret,
  defaultProvider: config.provider,
  audiences: ["bae6-ai"],
});
const chat = createChat({ session, origin: config.origin, aiUrl: config.aiUrl });

let stopping = false;
const app = createApp({
  session: session.handler,
  chat: createBridge({
    session,
    chat,
    store: createSqliteStore(config.dbPath),
    origin: config.origin,
  }),
  assets: await loadAssets(),
  origin: config.origin,
  ready: () => !stopping,
});
const running = await serve(app, config);
console.log(`bae6-chat listening on ${config.host}:${running.port}`);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    stopping = true;
    void running.shutdown().then(() => process.exit(0));
  });
}
