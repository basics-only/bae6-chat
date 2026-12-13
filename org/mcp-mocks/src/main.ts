import { loadOrg } from "@bae6-chat/larkspur";
import { createMcpServer } from "./mcp.ts";
import { mockTools } from "./servers.ts";

const PORTS: Record<string, number> = {
  "staff-directory": 8201,
  "it-helpdesk": 8202,
  "room-booking": 8203,
};

for (const [id, tools] of Object.entries(mockTools(loadOrg()))) {
  const port = PORTS[id];
  createMcpServer(id, tools).listen(port, "127.0.0.1", () => console.log(`${id} on ${port}`));
}
