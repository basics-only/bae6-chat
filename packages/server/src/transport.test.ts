import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";
import { fetchWithHost } from "./transport.ts";

let base: string;
const server = createServer((req, res) => {
  if (req.url === "/redirect") {
    res.writeHead(302, { location: "/elsewhere", "set-cookie": ["a=1", "b=2"] });
    res.end();
  } else if (req.url === "/empty") {
    res.writeHead(204).end();
  } else if (req.url === "/hang") {
    return;
  } else {
    res.end(JSON.stringify({ host: req.headers.host, method: req.method, body: "" }));
  }
});

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

describe("fetchWithHost", () => {
  it("sends the Host header it was given", async () => {
    const res = await fetchWithHost(`${base}/`, {
      headers: { host: "larkspur.bae6.localhost:8300" },
    });
    assert.equal(((await res.json()) as { host: string }).host, "larkspur.bae6.localhost:8300");
  });

  it("does not follow redirects and keeps every cookie", async () => {
    const res = await fetchWithHost(`${base}/redirect`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "/elsewhere");
    assert.deepEqual(res.headers.getSetCookie(), ["a=1", "b=2"]);
  });

  it("returns a bodyless response for 204", async () => {
    const res = await fetchWithHost(`${base}/empty`);
    assert.equal(res.status, 204);
    assert.equal(res.body, null);
  });

  it("posts a string body with its method", async () => {
    const res = await fetchWithHost(`${base}/`, { method: "POST", body: "x=1" });
    assert.equal(((await res.json()) as { method: string }).method, "POST");
  });

  it("rejects when the signal aborts and for bodies that are not strings", async () => {
    await assert.rejects(fetchWithHost(`${base}/hang`, { signal: AbortSignal.timeout(50) }));
    await assert.rejects(fetchWithHost(`${base}/`, { method: "POST", body: new Uint8Array(1) }));
    await assert.rejects(fetchWithHost("file:///etc/passwd"));
  });
});
