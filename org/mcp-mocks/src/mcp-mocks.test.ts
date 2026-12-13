import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";
import { loadOrg } from "@bae6-chat/larkspur";
import { createMcpServer, MAX_BODY_BYTES, PROTOCOL_VERSION } from "./mcp.ts";
import { buildRegistrations } from "./registry.ts";
import { mockTools, ROOMS } from "./servers.ts";

const org = loadOrg();
const open: Server[] = [];

async function start(id: string): Promise<string> {
  const tools = mockTools(org)[id];
  assert.ok(tools);
  const server = createMcpServer(id, tools);
  open.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const rpc = (base: string, method: string, params?: object, headers: object = {}) =>
  fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

async function callTool(base: string, name: string, args: object) {
  const body = (await (await rpc(base, "tools/call", { name, arguments: args })).json()) as {
    result?: { content: { text: string }[]; isError?: boolean };
    error?: { code: number };
  };
  return body;
}

after(() => {
  for (const s of open) s.close();
});

describe("mcp protocol", () => {
  it("answers initialize with the supported protocol version", async () => {
    const base = await start("room-booking");
    const body = (await (await rpc(base, "initialize")).json()) as {
      result: { protocolVersion: string };
    };
    assert.equal(body.result.protocolVersion, PROTOCOL_VERSION);
  });

  it("marks side-effecting tools as not read only", async () => {
    const base = await start("it-helpdesk");
    const body = (await (await rpc(base, "tools/list")).json()) as {
      result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
    };
    const hints = Object.fromEntries(
      body.result.tools.map((t) => [t.name, t.annotations.readOnlyHint]),
    );
    assert.deepEqual(hints, { create_ticket: false, get_ticket: true });
  });

  it("rejects browser origins, wrong methods and oversize bodies", async () => {
    const base = await start("room-booking");
    assert.equal((await rpc(base, "ping", {}, { origin: "https://evil.example" })).status, 403);
    assert.equal((await fetch(`${base}/mcp`)).status, 405);
    const big = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "x".repeat(MAX_BODY_BYTES + 1),
    });
    assert.equal(big.status, 413);
  });

  it("rejects malformed json and unknown methods", async () => {
    const base = await start("room-booking");
    const bad = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    assert.equal(bad.status, 400);
    const unknown = (await (await rpc(base, "nope")).json()) as { error: { code: number } };
    assert.equal(unknown.error.code, -32601);
  });
});

describe("staff directory", () => {
  it("hides deprovisioned and external personas", async () => {
    const base = await start("staff-directory");
    const dmitri = await callTool(base, "get_staff", { email: "dmitri.volkov@larkspur.test" });
    assert.equal(dmitri.result?.isError, true);
    const carl = await callTool(base, "get_staff", { email: "carl.winters@contractor.test" });
    assert.equal(carl.result?.isError, true);
  });

  it("finds an active member by name", async () => {
    const base = await start("staff-directory");
    const found = JSON.parse(
      (await callTool(base, "search_staff", { query: "ines" })).result?.content[0]?.text ?? "[]",
    );
    assert.equal(found[0].email, "ines.okafor@larkspur.test");
  });
});

describe("it helpdesk", () => {
  it("creates a ticket that can be read back", async () => {
    const base = await start("it-helpdesk");
    const created = JSON.parse(
      (
        await callTool(base, "create_ticket", {
          requester: "hana.brandt@larkspur.test",
          summary: "VPN drops",
        })
      ).result?.content[0]?.text ?? "{}",
    );
    const read = JSON.parse(
      (await callTool(base, "get_ticket", { id: created.id })).result?.content[0]?.text ?? "{}",
    );
    assert.deepEqual(read, created);
  });

  it("refuses a ticket with no summary", async () => {
    const base = await start("it-helpdesk");
    const res = await callTool(base, "create_ticket", { requester: "a@larkspur.test" });
    assert.equal(res.result?.isError, true);
  });
});

describe("room booking", () => {
  it("refuses a second booking of the same room and hour", async () => {
    const base = await start("room-booking");
    const slot = { room: ROOMS[0], date: "2027-03-01", hour: 10, bookedBy: "a@larkspur.test" };
    assert.equal((await callTool(base, "book_room", slot)).result?.isError, undefined);
    assert.equal((await callTool(base, "book_room", slot)).result?.isError, true);
  });

  it("refuses an hour outside opening times", async () => {
    const base = await start("room-booking");
    const res = await callTool(base, "book_room", {
      room: ROOMS[0],
      date: "2027-03-01",
      hour: 23,
      bookedBy: "a@larkspur.test",
    });
    assert.equal(res.result?.isError, true);
  });
});

describe("registry registrations", () => {
  it("covers every mcp_server resource with an https endpoint and declared tools", () => {
    const tools = {
      ...mockTools(org),
      "web-search": [{ name: "search_web", description: "Searches the public web." }],
    };
    const regs = buildRegistrations(org, (id) => `https://${id}.larkspur.test/mcp`, tools);
    const ids = org.resources
      .filter((r) => r.type === "mcp_server")
      .map((r) => r.id.slice("mcp_server:".length));
    assert.deepEqual(regs.map((r) => r.id).sort(), ids.sort());
    for (const r of regs) {
      assert.ok(r.version.endpoint.startsWith("https://"));
      assert.ok(r.version.tools.length > 0);
    }
  });
});
