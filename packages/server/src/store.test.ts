import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  type ConversationStore,
  createSqliteStore,
  LimitError,
  NotFoundError,
  type Scope,
} from "./index.ts";

const alice: Scope = { tenant: "larkspur", principal: "alice" };
const bob: Scope = { tenant: "larkspur", principal: "bob" };
const aliceElsewhere: Scope = { tenant: "other", principal: "alice" };

let store: ConversationStore;
beforeEach(() => {
  store = createSqliteStore(":memory:", {
    conversationsPerPrincipal: 2,
    messagesPerConversation: 3,
    messageChars: 10,
    titleChars: 10,
  });
});

describe("conversation store", () => {
  it("returns messages in the order they were appended", async () => {
    const { id } = await store.create(alice, "Hi");
    await store.append(alice, id, { role: "user", content: "one" });
    await store.append(alice, id, { role: "assistant", content: "two" });
    const messages = await store.messages(alice, id);
    assert.deepEqual(
      messages.map((m) => [m.role, m.content]),
      [
        ["user", "one"],
        ["assistant", "two"],
      ],
    );
  });

  it("lists the most recently active conversation first", async () => {
    const first = await store.create(alice, "first");
    const second = await store.create(alice, "second");
    await new Promise((resolve) => setTimeout(resolve, 2));
    await store.append(alice, first.id, { role: "user", content: "bump" });
    const ids = (await store.list(alice)).map((c) => c.id);
    assert.deepEqual(ids, [first.id, second.id]);
  });

  it("removes a conversation with its messages", async () => {
    const { id } = await store.create(alice, "Hi");
    await store.append(alice, id, { role: "user", content: "one" });
    await store.remove(alice, id);
    assert.deepEqual(await store.list(alice), []);
    await assert.rejects(store.messages(alice, id), NotFoundError);
  });
});

describe("isolation", () => {
  it("hides one principal's conversations from another", async () => {
    await store.create(alice, "secret");
    assert.deepEqual(await store.list(bob), []);
  });

  it("hides the same principal id in a different tenant", async () => {
    await store.create(alice, "secret");
    assert.deepEqual(await store.list(aliceElsewhere), []);
  });

  it("refuses to read, append to or delete another principal's conversation", async () => {
    const { id } = await store.create(alice, "secret");
    await assert.rejects(store.messages(bob, id), NotFoundError);
    await assert.rejects(store.append(bob, id, { role: "user", content: "x" }), NotFoundError);
    await assert.rejects(store.remove(bob, id), NotFoundError);
    assert.equal((await store.list(alice)).length, 1);
    assert.deepEqual(await store.messages(alice, id), []);
  });

  it("answers an unknown id the same way as someone else's", async () => {
    await assert.rejects(store.messages(alice, "missing"), NotFoundError);
  });
});

describe("limits", () => {
  it("stops a principal at the conversation limit without affecting others", async () => {
    await store.create(alice, "1");
    await store.create(alice, "2");
    await assert.rejects(store.create(alice, "3"), LimitError);
    await store.create(bob, "ok");
  });

  it("frees room when a conversation is deleted", async () => {
    const { id } = await store.create(alice, "1");
    await store.create(alice, "2");
    await store.remove(alice, id);
    await store.create(alice, "3");
  });

  it("stops a conversation at the message limit", async () => {
    const { id } = await store.create(alice, "Hi");
    for (let i = 0; i < 3; i++) await store.append(alice, id, { role: "user", content: "x" });
    await assert.rejects(store.append(alice, id, { role: "user", content: "x" }), LimitError);
    assert.equal((await store.messages(alice, id)).length, 3);
  });

  it("rejects an oversize message and an oversize title", async () => {
    const { id } = await store.create(alice, "Hi");
    await assert.rejects(
      store.append(alice, id, { role: "user", content: "x".repeat(11) }),
      LimitError,
    );
    await assert.rejects(store.create(alice, "t".repeat(11)), LimitError);
  });
});
