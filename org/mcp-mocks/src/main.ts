import { loadOrg } from "@bae6-chat/larkspur";
import { createMcpServer } from "./mcp.ts";
import { mockTools } from "./servers.ts";

const PORTS: Record<string, number> = {
  "staff-directory": 8201,
  "it-helpdesk": 8202,
  "room-booking": 8203,
};

const host = process.env.MCP_HOST ?? "127.0.0.1";

for (const [id, tools] of Object.entries(mockTools(loadOrg()))) {
  const port = PORTS[id];
  createMcpServer(id, tools).listen(port, host, () => console.log(`${id} on ${host}:${port}`));
}
