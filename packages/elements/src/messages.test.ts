import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { type Bae6Messages, defineElements } from "./index.ts";

defineElements();

let el: Bae6Messages;
const articles = () => [...(el.shadowRoot?.querySelectorAll("article") ?? [])];

beforeEach(() => {
  el = document.createElement("bae6-messages") as Bae6Messages;
  document.body.replaceChildren(el);
});

describe("bae6-messages", () => {
  it("exposes the conversation as a live log region", () => {
    const log = el.shadowRoot?.querySelector("[role=log]");
    assert.equal(log?.getAttribute("aria-live"), "polite");
    assert.equal(log?.getAttribute("tabindex"), "0");
  });

  it("renders each message with its author and markdown body", () => {
    el.messages = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "**yo**" },
    ];
    const [first, second] = articles();
    assert.equal(first?.querySelector(".author")?.textContent, "You");
    assert.equal(second?.querySelector("strong")?.textContent, "yo");
  });

  it("keeps unchanged messages and updates only the one that grew", () => {
    el.messages = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "a" },
    ];
    const [first, second] = articles();
    el.messages = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "ab" },
    ];
    assert.equal(articles()[0], first);
    assert.equal(articles()[1], second);
    assert.equal(second?.textContent?.includes("ab"), true);
  });

  it("removes messages that are no longer present", () => {
    el.messages = [
      { role: "user", content: "1" },
      { role: "user", content: "2" },
    ];
    el.messages = [{ role: "user", content: "1" }];
    assert.equal(articles().length, 1);
  });

  it("announces errors as alerts", () => {
    el.messages = [{ role: "error", content: "Denied" }];
    assert.equal(articles()[0]?.getAttribute("role"), "alert");
  });
});

describe("bae6-messages role changes", () => {
  it("announces an error that takes over an assistant message's slot", () => {
    el.messages = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "partial" },
    ];
    el.messages = [
      { role: "user", content: "hi" },
      { role: "error", content: "Denied" },
    ];
    assert.equal(articles()[1]?.getAttribute("role"), "alert");
  });
});
