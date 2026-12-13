import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

export const PROTOCOL_VERSION = "2025-06-18";
export const MAX_BODY_BYTES = 64 * 1024;

export class ToolError extends Error {}

export type Tool = {
  name: string;
  description: string;
  inputSchema: object;
  readOnly: boolean;
  run(args: Record<string, unknown>): unknown;
};

type Rpc = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const failure = (id: unknown, code: number, message: string) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

function send(res: ServerResponse, status: number, body?: unknown): void {
  if (body === undefined) {
    res.writeHead(status).end();
    return;
  }
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function call(tools: Map<string, Tool>, id: unknown, params: unknown) {
  if (!isObject(params) || typeof params.name !== "string") {
    return failure(id, -32602, "name is required");
  }
  const tool = tools.get(params.name);
  if (!tool) return failure(id, -32602, `unknown tool ${params.name}`);
  const args = params.arguments ?? {};
  if (!isObject(args)) return failure(id, -32602, "arguments must be an object");
  try {
    const text = JSON.stringify(tool.run(args));
    return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } };
  } catch (e) {
    if (!(e instanceof ToolError)) throw e;
    const content = [{ type: "text", text: e.message }];
    return { jsonrpc: "2.0", id, result: { content, isError: true } };
  }
}

function dispatch(name: string, tools: Map<string, Tool>, msg: Rpc) {
  const { id, method, params } = msg;
  switch (method) {
    case "initialize":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name, version: "1.0.0" },
        },
      };
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: [...tools.values()].map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: { readOnlyHint: t.readOnly },
          })),
        },
      };
    case "tools/call":
      return call(tools, id, params);
    default:
      return failure(id, -32601, "method not found");
  }
}

export function createMcpServer(name: string, toolList: Tool[]): Server {
  const tools = new Map(toolList.map((t) => [t.name, t]));
  return createServer(async (req, res) => {
    if (req.url === "/health/live" && req.method === "GET") return send(res, 200, { status: "ok" });
    if (req.url !== "/mcp") return send(res, 404);
    if (req.method !== "POST") return send(res, 405);
    if (req.headers.origin !== undefined) return send(res, 403);
    if (!req.headers["content-type"]?.startsWith("application/json")) return send(res, 415);
    const raw = await readBody(req);
    if (raw === undefined) return send(res, 413);
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return send(res, 400, failure(null, -32700, "parse error"));
    }
    if (!isObject(msg) || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
      return send(res, 400, failure(null, -32600, "invalid request"));
    }
    if (msg.id === undefined) return send(res, 202);
    try {
      return send(res, 200, dispatch(name, tools, msg));
    } catch {
      return send(res, 200, failure(msg.id, -32603, "internal error"));
    }
  });
}
