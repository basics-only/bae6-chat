import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { type Bae6Chat, type Bae6Composer, defineElements } from "./index.ts";

defineElements();

const frame = (type: string, payload: object = {}) =>
  `event: ${type}\ndata: ${JSON.stringify({ v: 1, type, ...payload })}\n\n`;

function reply(chunks: string[], status = 200, headers: Record<string, string> = {}): Response {
  const bytes = chunks.map((chunk) => new TextEncoder().encode(chunk));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    body: {
      getReader: () => ({
        read: async () => {
          const value = bytes.shift();
          return value ? { done: false, value } : { done: true, value: undefined };
        },
        cancel: async () => {},
      }),
    },
  } as unknown as Response;
}

let chat: Bae6Chat;
let requests: { url: string; init: RequestInit }[];
let errors: unknown[];

const setup = (response: () => Promise<Response>) => {
  chat = document.createElement("bae6-chat") as Bae6Chat;
  chat.setAttribute("endpoint", "/api/chat");
  chat.fetchImpl = async (url, init) => {
    requests.push({ url: String(url), init: init as RequestInit });
    return response();
  };
  chat.addEventListener("bae6-error", (e) => errors.push((e as CustomEvent).detail));
  document.body.replaceChildren(chat);
};

const composer = () => chat.shadowRoot?.querySelector("bae6-composer") as Bae6Composer;
const articles = () => [
  ...(chat.shadowRoot?.querySelector("bae6-messages")?.shadowRoot?.querySelectorAll("article") ??
    []),
];

async function say(text: string) {
  const area = composer().shadowRoot?.querySelector("textarea") as HTMLTextAreaElement;
  area.value = text;
  area.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
  );
  for (let i = 0; i < 50 && composer().disabled; i++) await new Promise((r) => setTimeout(r, 0));
  assert.equal(composer().disabled, false, "composer should be enabled again");
}

beforeEach(() => {
  requests = [];
  errors = [];
});

describe("bae6-chat", () => {
  it("streams text deltas into one assistant message", async () => {
    const body =
      frame("text.delta", { text: "Hel" }) + frame("text.delta", { text: "lo" }) + frame("done");
    setup(async () => reply([body.slice(0, 30), body.slice(30)]));
    await say("hi");
    assert.deepEqual(
      articles().map((a) => a.querySelector(".body")?.textContent),
      ["hi", "Hello"],
    );
  });

  it("posts the message to the endpoint with same-origin credentials", async () => {
    setup(async () => reply([frame("done")]));
    chat.setAttribute("conversation-id", "c1");
    await say("hi");
    assert.equal(requests[0]?.url, "/api/chat");
    assert.equal(requests[0]?.init.credentials, "same-origin");
    assert.deepEqual(JSON.parse(requests[0]?.init.body as string), {
      message: "hi",
      conversationId: "c1",
    });
  });

  it("sends the conversation id the server started with the next message", async () => {
    setup(async () => reply([frame("done")], 200, { "x-conversation-id": "c9" }));
    await say("one");
    await say("two");
    assert.equal(JSON.parse(requests[0]?.init.body as string).conversationId, undefined);
    assert.equal(JSON.parse(requests[1]?.init.body as string).conversationId, "c9");
  });

  it("shows a denial reason from the stream as an error", async () => {
    setup(async () =>
      reply([frame("error", { code: "denied", message: "Legal may not use agents." })]),
    );
    await say("hi");
    const last = articles().at(-1);
    assert.equal(last?.getAttribute("role"), "alert");
    assert.match(last?.textContent ?? "", /Legal may not use agents\./);
  });

  it("shows a sign-in message on 401 and drops the empty reply", async () => {
    setup(async () => reply([], 401));
    await say("hi");
    assert.equal(articles().length, 2);
    assert.match(articles()[1]?.textContent ?? "", /sign in again/);
  });

  it("reports a stream that ends without done, keeping what arrived", async () => {
    setup(async () => reply([frame("text.delta", { text: "partial" })]));
    await say("hi");
    assert.equal(errors.length, 1);
    assert.match(articles().at(-1)?.textContent ?? "", /interrupted/);
    assert.match(articles()[1]?.textContent ?? "", /partial/);
  });

  it("reports a network failure and re-enables the composer", async () => {
    setup(async () => {
      throw new TypeError("network down");
    });
    await say("hi");
    assert.equal(errors.length, 1);
    assert.match(articles().at(-1)?.textContent ?? "", /interrupted/);
  });

  it("refuses to send without an endpoint", async () => {
    setup(async () => reply([frame("done")]));
    chat.removeAttribute("endpoint");
    await say("hi");
    assert.equal(requests.length, 0);
    assert.equal(errors.length, 1);
  });
});
