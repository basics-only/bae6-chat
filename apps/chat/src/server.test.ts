import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { serve } from "./server.ts";

const options = { host: "127.0.0.1", port: 0, origin: "http://chat.test", drainMs: 200 };

describe("server", () => {
  it("streams the response as it is produced", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = await serve(async () => {
      const encoder = new TextEncoder();
      return new Response(
        new ReadableStream({
          async start(controller) {
            controller.enqueue(encoder.encode("first"));
            await gate;
            controller.enqueue(encoder.encode("second"));
            controller.close();
          },
        }),
      );
    }, options);
    try {
      const response = await fetch(`http://127.0.0.1:${running.port}/`);
      const reader = (response.body as ReadableStream<Uint8Array>).getReader();
      assert.equal(new TextDecoder().decode((await reader.read()).value), "first");
      release();
      assert.equal(new TextDecoder().decode((await reader.read()).value), "second");
    } finally {
      release();
      await running.shutdown();
    }
  });

  it("builds request URLs from the configured origin, not the Host header", async () => {
    let seen = "";
    const running = await serve(async (request) => {
      seen = request.url;
      return new Response("ok");
    }, options);
    try {
      await fetch(`http://127.0.0.1:${running.port}/x?y=1`, { headers: { host: "evil.test" } });
      assert.equal(seen, "http://chat.test/x?y=1");
    } finally {
      await running.shutdown();
    }
  });

  it("aborts the request signal when the client disconnects", async () => {
    let aborted: () => void = () => {};
    const signalled = new Promise<void>((resolve) => {
      aborted = resolve;
    });
    const running = await serve(async (request) => {
      request.signal.addEventListener("abort", () => aborted());
      return new Response(new ReadableStream({ start() {} }));
    }, options);
    try {
      const client = new AbortController();
      const response = await fetch(`http://127.0.0.1:${running.port}/`, { signal: client.signal });
      client.abort();
      await response.body?.cancel().catch(() => {});
      await signalled;
    } finally {
      await running.shutdown();
    }
  });

  it("lets an in-flight response finish while draining", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = await serve(
      async () => {
        await gate;
        return new Response("done");
      },
      { ...options, drainMs: 5000 },
    );
    const pending = fetch(`http://127.0.0.1:${running.port}/`).then((r) => r.text());
    await new Promise((resolve) => setTimeout(resolve, 50));
    const stopped = running.shutdown();
    release();
    assert.equal(await pending, "done");
    await stopped;
  });

  it("cuts off a response that outlasts the drain deadline", async () => {
    const running = await serve(
      async () => new Response(new ReadableStream({ start() {} })),
      options,
    );
    const response = await fetch(`http://127.0.0.1:${running.port}/`);
    const stopped = running.shutdown();
    await assert.rejects(response.text());
    await stopped;
  });
});
