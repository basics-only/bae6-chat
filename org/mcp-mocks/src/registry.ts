import type { Org } from "@bae6-chat/larkspur";
import { PROTOCOL_VERSION } from "./mcp.ts";

export type Registration = {
  id: string;
  team: string;
  name: string;
  version: {
    version: string;
    endpoint: string;
    protocolVersion: string;
    transport: "streamable-http";
    authentication: { method: "none" };
    tools: { name: string; description: string }[];
  };
};

export function buildRegistrations(
  org: Org,
  endpoint: (serverId: string) => string,
  tools: Record<string, { name: string; description: string }[]>,
): Registration[] {
  return org.resources
    .filter((r) => r.type === "mcp_server")
    .map((r) => {
      const id = r.id.slice("mcp_server:".length);
      return {
        id,
        team: r.unit,
        name: r.name,
        version: {
          version: "1.0.0",
          endpoint: endpoint(id),
          protocolVersion: PROTOCOL_VERSION,
          transport: "streamable-http",
          authentication: { method: "none" },
          tools: tools[id] ?? [],
        },
      };
    });
}
