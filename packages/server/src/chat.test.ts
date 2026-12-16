import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseStream } from "@bae6-chat/protocol";
import { createChat, type Session, UnauthenticatedError } from "./index.ts";

const ORIGIN = "http://larkspur.bae6.localhost:8200";

type Call = { path: string; init: RequestInit };

const frame = (data: unknown) =>
  `data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;
const delta = (text: string) => frame({ choices: [{ delta: { content: text } }] });

function sse(frames: string[], hang?: { signal: AbortSignal }) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const f of frames) controller.enqueue(encoder.encode(f));
        if (!hang) controller.close();
        else hang.signal.addEventListener("abort", () => controller.error(new Error("aborted")));
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

const refusal = (status: number, code: string, message: string) =>
  new Response(JSON.stringify({ code, message, requestId: "r1" }), { status });

function setup(
  answer: (call: Call) => Response | Promise<Response>,
  options: { signedIn?: boolean; streamTimeoutMs?: number } = {},
) {
  const calls: Call[] = [];
  const session = {
    tokenFor: async () => {
      if (options.signedIn === false) throw new UnauthenticatedError();
      return "tok";
    },
  } as unknown as Session;
  const handler = createChat({
    session,
    origin: ORIGIN,
    aiUrl: "http://ai.bae6.localhost:8095",
    streamTimeoutMs: options.streamTimeoutMs,
    fetchImpl: (async (input: URL, init: RequestInit) => {
      const call = { path: input.pathname, init };
      calls.push(call);
      return answer(call);
    }) as unknown as typeof fetch,
  });
  return { handler, calls };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/messages`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { origin: ORIGIN, ...headers },
  });

const hello = { model: "claude", messages: [{ role: "user", content: "hi" }] };

const eventsOf = async (res: Response) => parseStream(await res.text());

describe("streaming a reply", () => {
  it("relays gateway deltas as protocol events ending in done", async () => {
    const { handler } = setup(() => sse([delta("Hel"), delta("lo"), frame("[DONE]")]));
    const res = await handler(post(hello));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/event-stream");
    assert.deepEqual(await eventsOf(res), [
      { v: 1, type: "text.delta", text: "Hel" },
      { v: 1, type: "text.delta", text: "lo" },
      { v: 1, type: "done" },
    ]);
  });

  it("sends the caller's token and a bounded streaming request to the gateway", async () => {
    const { handler, calls } = setup(() => sse([frame("[DONE]")]));
    await (await handler(post(hello))).text();
    const call = calls[0] as Call;
    assert.equal(call.path, "/v1/chat/completions");
    assert.equal((call.init.headers as Record<string, string>).authorization, "Bearer tok");
    assert.deepEqual(JSON.parse(call.init.body as string), {
      ...hello,
      max_tokens: 1024,
      stream: true,
    });
  });

  it("ends with an error when the gateway stream stops before [DONE]", async () => {
    const { handler } = setup(() => sse([delta("partial")]));
    const events = await eventsOf(await handler(post(hello)));
    assert.equal(events.at(-1)?.type, "error");
  });

  it("shows a gateway error frame as a protocol error", async () => {
    const { handler } = setup(() =>
      sse([
        delta("a"),
        frame({ error: { code: "provider_error", message: "The provider call failed." } }),
      ]),
    );
    const events = await eventsOf(await handler(post(hello)));
    assert.deepEqual(events.at(-1), {
      v: 1,
      type: "error",
      code: "unavailable",
      message: "The provider call failed.",
    });
  });

  it("stops with a limit error once the reply passes its size bound", async () => {
    const big = "x".repeat(20_000);
    const { handler } = setup(() => sse([delta(big), delta(big), delta("never"), frame("[DONE]")]));
    const events = await eventsOf(await handler(post(hello)));
    assert.deepEqual(
      events.map((e) => e.type),
      ["text.delta", "error"],
    );
    assert.equal((events[1] as { code: string }).code, "limit");
  });

  it("stops with a limit error when the reply outlasts the deadline", async () => {
    const { handler } = setup(
      (call) => sse([delta("a")], { signal: call.init.signal as AbortSignal }),
      {
        streamTimeoutMs: 30,
      },
    );
    const keepAlive = setTimeout(() => {}, 5000); // AbortSignal.timeout alone does not hold the loop open
    const events = await eventsOf(await handler(post(hello)));
    clearTimeout(keepAlive);
    assert.deepEqual(events.at(-1), {
      v: 1,
      type: "error",
      code: "limit",
      message: "The reply took too long.",
    });
  });

  it("aborts the gateway call when the client disconnects", async () => {
    let upstream: AbortSignal | undefined;
    const { handler } = setup((call) => {
      upstream = call.init.signal as AbortSignal;
      return sse([delta("a")], { signal: upstream });
    });
    const res = await handler(post(hello));
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await reader.cancel();
    assert.equal(upstream?.aborted, true);
  });
});

describe("gateway refusals", () => {
  const cases: [number, string, string, string][] = [
    [403, "forbidden", "You may not invoke claude.", "denied"],
    [402, "budget_exceeded", "This request would exceed the organization's budget.", "limit"],
    [429, "rate_limited", "The provider is throttling.", "limit"],
    [404, "not_found", "Model not found.", "invalid_request"],
    [503, "unavailable", "Metering is unavailable.", "unavailable"],
  ];
  for (const [status, code, message, expected] of cases) {
    it(`shows HTTP ${status} ${code} as a ${expected} error with the gateway's reason`, async () => {
      const { handler } = setup(() => refusal(status, code, message));
      const events = await eventsOf(await handler(post(hello)));
      assert.deepEqual(events, [{ v: 1, type: "error", code: expected, message }]);
    });
  }

  it("shows an unreachable gateway as an unavailable error", async () => {
    const { handler } = setup(() => {
      throw new TypeError("fetch failed");
    });
    const events = await eventsOf(await handler(post(hello)));
    assert.equal((events[0] as { code: string }).code, "unavailable");
  });

  it("answers 401 when the gateway rejects the token", async () => {
    const { handler } = setup(() => refusal(401, "unauthenticated", "no"));
    assert.equal((await handler(post(hello))).status, 401);
  });
});

describe("request checks", () => {
  it("answers 401 without calling the gateway when the user is signed out", async () => {
    const { handler, calls } = setup(() => sse([]), { signedIn: false });
    assert.equal((await handler(post(hello))).status, 401);
    assert.equal(calls.length, 0);
  });

  it("refuses a cross-site post before the gateway is called", async () => {
    const { handler, calls } = setup(() => sse([]));
    const res = await handler(post(hello, { origin: "https://evil.example" }));
    assert.equal(res.status, 403);
    assert.equal(calls.length, 0);
  });

  const invalid: [string, unknown][] = [
    ["not json", "{"],
    ["no model", { messages: hello.messages }],
    ["a model id with a path", { ...hello, model: "../admin" }],
    ["no messages", { model: "claude", messages: [] }],
    ["too many messages", { model: "claude", messages: Array(21).fill(hello.messages[0]) }],
    ["a system role", { model: "claude", messages: [{ role: "system", content: "x" }] }],
    [
      "an overlong message",
      { model: "claude", messages: [{ role: "user", content: "x".repeat(4001) }] },
    ],
    [
      "a last message from the assistant",
      { model: "claude", messages: [{ role: "assistant", content: "x" }] },
    ],
  ];
  for (const [name, body] of invalid) {
    it(`answers 400 for ${name} without calling the gateway`, async () => {
      const { handler, calls } = setup(() => sse([]));
      assert.equal((await handler(post(body))).status, 400);
      assert.equal(calls.length, 0);
    });
  }

  it("answers 413 for a request body over the size bound", async () => {
    const { handler, calls } = setup(() => sse([]));
    assert.equal((await handler(post("x".repeat(70_000)))).status, 413);
    assert.equal(calls.length, 0);
  });

  it("answers 404 for unknown routes", async () => {
    const { handler } = setup(() => sse([]));
    assert.equal((await handler(new Request(`${ORIGIN}/other`))).status, 404);
  });
});

describe("listing models", () => {
  const listing = (data: unknown[]) => new Response(JSON.stringify({ object: "list", data }));
  const get = () => new Request(`${ORIGIN}/models`);

  it("lists only models and routes that can stream chat", async () => {
    const { handler, calls } = setup(() =>
      listing([
        { id: "claude", object: "model", capabilities: { operations: ["chat", "chat_stream"] } },
        { id: "titan-embed", object: "model", capabilities: { operations: ["embed"] } },
        { id: "smart", object: "route", capabilities: { operations: ["chat_stream"] } },
        { id: "../bad", capabilities: { operations: ["chat_stream"] } },
        { object: "model" },
      ]),
    );
    const res = await handler(get());
    assert.deepEqual(await res.json(), { models: [{ id: "claude" }, { id: "smart" }] });
    assert.equal((calls[0] as Call).path, "/v1/models");
  });

  it("passes a gateway denial through as 403 and rejected tokens as 401", async () => {
    assert.equal((await setup(() => refusal(403, "forbidden", "no")).handler(get())).status, 403);
    assert.equal(
      (await setup(() => refusal(401, "unauthenticated", "no")).handler(get())).status,
      401,
    );
  });

  it("answers 503 when the gateway fails or returns junk", async () => {
    assert.equal((await setup(() => refusal(500, "internal", "x")).handler(get())).status, 503);
    assert.equal((await setup(() => new Response("not json")).handler(get())).status, 503);
  });
});
