import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type ChatEvent,
  createStreamParser,
  encodeEvent,
  MAX_EVENTS_PER_STREAM,
  MAX_FIELD_CHARS,
  MAX_FRAME_CHARS,
  ProtocolError,
  parseEvent,
  parseStream,
} from "./index.ts";

const frame = (type: string, payload: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ v: 1, type, ...payload })}\n\n`;

describe("example streams", () => {
  it("parses a plain answer", () => {
    const body = frame("text.delta", { text: "Hello" }) + frame("done", {});
    assert.deepEqual(parseStream(body), [
      { v: 1, type: "text.delta", text: "Hello" },
      { v: 1, type: "done" },
    ]);
  });

  it("parses a retrieval answer with a tool call, result and citation", () => {
    const body =
      frame("tool.call", { id: "t1", name: "search_policies", args: { query: "leave" } }) +
      frame("tool.result", { id: "t1", ok: true, output: "3 hits" }) +
      frame("text.delta", { text: "Staff get 20 days." }) +
      frame("citation", {
        id: "c1",
        title: "HR Handbook",
        source: "hr/handbook.pdf",
        quote: "20 days",
      }) +
      frame("done", {});
    assert.deepEqual(
      parseStream(body).map((event) => event.type),
      ["tool.call", "tool.result", "text.delta", "citation", "done"],
    );
  });

  it("parses a skill and an agent run", () => {
    const body =
      frame("skill", { name: "summarize-policy", state: "started" }) +
      frame("agent.run", { runId: "r1", status: "running", detail: "step 2 of 5" }) +
      frame("agent.run", { runId: "r1", status: "succeeded" }) +
      frame("skill", { name: "summarize-policy", state: "finished" }) +
      frame("done", {});
    assert.equal(parseStream(body).length, 5);
  });

  it("ends a denied stream with a user-safe reason", () => {
    const body = frame("error", { code: "denied", message: "Legal may not use agents." });
    assert.deepEqual(parseStream(body), [
      { v: 1, type: "error", code: "denied", message: "Legal may not use agents." },
    ]);
  });
});

describe("encodeEvent", () => {
  it("round-trips every event through the wire format", () => {
    const events: ChatEvent[] = [
      { v: 1, type: "text.delta", text: "line one\nline two\n\nline four" },
      { v: 1, type: "tool.call", id: "t1", name: "n", args: { a: 1 } },
      { v: 1, type: "tool.result", id: "t1", ok: false, output: "" },
      { v: 1, type: "citation", id: "c1", title: "T", source: "s" },
      { v: 1, type: "done" },
    ];
    assert.deepEqual(parseStream(events.map(encodeEvent).join("")), events);
  });

  it("refuses to emit an invalid event", () => {
    const bad = { v: 1, type: "error", code: "oops", message: "x" } as unknown as ChatEvent;
    assert.throws(() => encodeEvent(bad), ProtocolError);
  });
});

describe("parseEvent rejects", () => {
  const reject = (payload: unknown) =>
    assert.throws(() => parseEvent(JSON.stringify(payload)), ProtocolError);

  it("a missing or different protocol version", () => {
    reject({ type: "done" });
    reject({ v: 2, type: "done" });
  });

  it("an unknown event type", () => {
    reject({ v: 1, type: "text.delta2", text: "x" });
  });

  it("an unknown error code", () => {
    reject({ v: 1, type: "error", code: "teapot", message: "x" });
  });

  it("an error without a message to show", () => {
    reject({ v: 1, type: "error", code: "denied" });
  });

  it("text over the field limit", () => {
    reject({ v: 1, type: "text.delta", text: "x".repeat(MAX_FIELD_CHARS + 1) });
  });

  it("tool arguments that are not an object", () => {
    reject({ v: 1, type: "tool.call", id: "t", name: "n", args: [1] });
  });

  it("input that is not JSON", () => {
    assert.throws(() => parseEvent("{nope"), ProtocolError);
  });

  it("drops fields it does not know", () => {
    const event = parseEvent(JSON.stringify({ v: 1, type: "done", token: "secret" }));
    assert.deepEqual(event, { v: 1, type: "done" });
  });
});

describe("parseStream rejects", () => {
  it("a stream with no terminal event", () => {
    assert.throws(() => parseStream(frame("text.delta", { text: "hi" })), ProtocolError);
  });

  it("events after the terminal event", () => {
    const body = frame("done", {}) + frame("text.delta", { text: "late" });
    assert.throws(() => parseStream(body), ProtocolError);
  });

  it("a frame whose event name disagrees with its payload", () => {
    const body = `event: done\ndata: ${JSON.stringify({ v: 1, type: "text.delta", text: "x" })}\n\n`;
    assert.throws(() => parseStream(body), ProtocolError);
  });

  it("a frame without a data line", () => {
    assert.throws(() => parseStream("event: done\n\n"), ProtocolError);
  });

  it("more events than the stream limit", () => {
    const body =
      frame("text.delta", { text: "x" }).repeat(MAX_EVENTS_PER_STREAM) + frame("done", {});
    assert.throws(() => parseStream(body), ProtocolError);
  });
});

describe("createStreamParser", () => {
  const body = frame("text.delta", { text: "Hello" }) + frame("done", {});

  it("yields the same events when the stream arrives one character at a time", () => {
    const parser = createStreamParser();
    const events = [...body].flatMap((char) => parser.push(char));
    parser.end();
    assert.deepEqual(events, parseStream(body));
  });

  it("holds back a partial frame until it completes", () => {
    const parser = createStreamParser();
    assert.deepEqual(parser.push(body.slice(0, 20)), []);
  });

  it("rejects a frame that never ends once it passes the frame limit", () => {
    const parser = createStreamParser();
    assert.throws(() => parser.push("data: ".padEnd(MAX_FRAME_CHARS + 1, "x")), ProtocolError);
  });

  it("rejects end of input before a terminal event", () => {
    const parser = createStreamParser();
    parser.push(frame("text.delta", { text: "hi" }));
    assert.throws(() => parser.end(), ProtocolError);
  });

  it("rejects data that arrives after the terminal event", () => {
    const parser = createStreamParser();
    parser.push(frame("done", {}));
    assert.throws(() => parser.push(frame("text.delta", { text: "late" })), ProtocolError);
  });
});
