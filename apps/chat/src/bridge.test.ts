import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type ChatEvent, encodeEvent } from "@bae6-chat/protocol";
import { createSqliteStore, type Session, UnauthenticatedError } from "@bae6-chat/server";
import { createBridge } from "./bridge.ts";

const ORIGIN = "http://larkspur.bae6.localhost:8300";
const NOVA = { tenant: "larkspur", principal: "nova" };
const ORION = { tenant: "larkspur", principal: "orion" };

const event = (e: object) => ({ v: 1, ...e }) as ChatEvent;
const sse = (events: ChatEvent[]) =>
  new Response(events.map(encodeEvent).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
const modelsReply = (ids: string[]) => Response.json({ models: ids.map((id) => ({ id })) });

function setup(
  options: {
    models?: string[];
    reply?: ChatEvent[];
    storeLimits?: { conversationsPerPrincipal: number };
  } = {},
) {
  const store = createSqliteStore(":memory:", options.storeLimits);
  const sent: { model: string; messages: { role: string; content: string }[] }[] = [];
  const session = {
    whoami: async (request: Request) => {
      const user = /user=(\w+)/.exec(request.headers.get("cookie") ?? "")?.[1];
      if (!user) throw new UnauthenticatedError();
      return { id: user, tenantId: "larkspur", orgPath: [] };
    },
  } as unknown as Session;
  const chat = async (request: Request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/models") return modelsReply(options.models ?? ["gpt-a", "gpt-b"]);
    if (pathname === "/messages") {
      sent.push((await request.json()) as (typeof sent)[number]);
      return sse(
        options.reply ?? [
          event({ type: "text.delta", text: "Hel" }),
          event({ type: "text.delta", text: "lo" }),
          event({ type: "done" }),
        ],
      );
    }
    return new Response("delegated", { status: 200 });
  };
  const bridge = createBridge({ session, chat, store, origin: ORIGIN });
  const post = (body: unknown, user = "nova", headers: Record<string, string> = {}) =>
    bridge(
      new Request(`${ORIGIN}/chat`, {
        method: "POST",
        headers: { origin: ORIGIN, cookie: `user=${user}`, ...headers },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
  return { store, sent, bridge, post };
}

describe("bridge", () => {
  it("starts a conversation, streams the reply and stores the turn", async () => {
    const { store, sent, post } = setup();
    const res = await post({ message: "hi" });
    const id = res.headers.get("x-conversation-id") as string;
    assert.match(await res.text(), /Hel[\s\S]*lo[\s\S]*done/);
    assert.deepEqual(sent, [{ model: "gpt-a", messages: [{ role: "user", content: "hi" }] }]);
    assert.deepEqual(
      (await store.messages(NOVA, id)).map(({ role, content }) => ({ role, content })),
      [
        { role: "user", content: "hi" },
        { role: "assistant", content: "Hello" },
      ],
    );
  });

  it("sends earlier turns of the same conversation to the model", async () => {
    const { sent, post } = setup();
    const first = await post({ message: "one" });
    const id = first.headers.get("x-conversation-id");
    await first.text();
    await (await post({ message: "two", conversationId: id })).text();
    assert.deepEqual(sent[1]?.messages, [
      { role: "user", content: "one" },
      { role: "assistant", content: "Hello" },
      { role: "user", content: "two" },
    ]);
  });

  it("answers 404 for another principal's conversation without calling the model", async () => {
    const { store, sent, post } = setup();
    const { id } = await store.create(NOVA, "private");
    const res = await post({ message: "peek", conversationId: id }, "orion");
    assert.equal(res.status, 404);
    assert.equal(sent.length, 0);
    assert.deepEqual(await store.messages(NOVA, id), []);
    assert.deepEqual(await store.list(ORION), []);
  });

  it("does not store a turn whose reply ended in an error", async () => {
    const { store, post } = setup({
      reply: [
        event({ type: "text.delta", text: "par" }),
        event({ type: "error", code: "limit", message: "cut" }),
      ],
    });
    const res = await post({ message: "hi" });
    await res.text();
    const id = res.headers.get("x-conversation-id") as string;
    assert.deepEqual(await store.messages(NOVA, id), []);
  });

  it("refuses when the principal may use no model", async () => {
    const { sent, post } = setup({ models: [] });
    assert.equal((await post({ message: "hi" })).status, 403);
    assert.equal(sent.length, 0);
  });

  it("answers 409 when the principal has too many conversations", async () => {
    const { post } = setup({ storeLimits: { conversationsPerPrincipal: 1 } });
    await (await post({ message: "one" })).text();
    assert.equal((await post({ message: "two" })).status, 409);
  });

  it("refuses requests from another origin, without a session, or malformed", async () => {
    const { sent, post } = setup();
    assert.equal(
      (await post({ message: "hi" }, "nova", { origin: "http://evil.example" })).status,
      403,
    );
    assert.equal((await post({ message: "hi" }, "", { cookie: "" })).status, 401);
    assert.equal((await post("not json")).status, 400);
    assert.equal((await post({ message: "" })).status, 400);
    assert.equal((await post({ message: "x".repeat(4001) })).status, 400);
    assert.equal((await post({ message: "hi", conversationId: "../etc" })).status, 400);
    assert.equal((await post({ message: "x".repeat(20_000) })).status, 413);
    assert.equal(sent.length, 0);
  });

  it("hands every other route to the chat handler", async () => {
    const { bridge } = setup();
    const res = await bridge(new Request(`${ORIGIN}/elsewhere`));
    assert.equal(await res.text(), "delegated");
  });
});
