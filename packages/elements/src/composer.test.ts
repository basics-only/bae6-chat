import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { type Bae6Composer, defineElements, MAX_INPUT_CHARS } from "./index.ts";

defineElements();

let el: Bae6Composer;
let sent: string[];
const textarea = () => el.shadowRoot?.querySelector("textarea") as HTMLTextAreaElement;
const press = (key: string, shiftKey = false) =>
  textarea().dispatchEvent(
    new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }),
  );

beforeEach(() => {
  el = document.createElement("bae6-composer") as Bae6Composer;
  document.body.replaceChildren(el);
  sent = [];
  el.addEventListener("bae6-send", (e) => sent.push((e as CustomEvent).detail.text));
});

describe("bae6-composer", () => {
  it("sends trimmed text on Enter and clears the field", () => {
    textarea().value = "  hello  ";
    press("Enter");
    assert.deepEqual(sent, ["hello"]);
    assert.equal(textarea().value, "");
  });

  it("keeps Shift+Enter for a new line", () => {
    textarea().value = "hello";
    press("Enter", true);
    assert.deepEqual(sent, []);
  });

  it("sends nothing for blank input", () => {
    textarea().value = "   ";
    press("Enter");
    assert.deepEqual(sent, []);
  });

  it("sends nothing while disabled, but keeps the text and keyboard focus target", () => {
    el.disabled = true;
    textarea().value = "hello";
    press("Enter");
    assert.deepEqual(sent, []);
    assert.equal(textarea().value, "hello");
    assert.equal(textarea().disabled, false);
  });

  it("limits how much can be typed", () => {
    assert.equal(textarea().maxLength, MAX_INPUT_CHARS);
  });

  it("labels the field for screen readers", () => {
    assert.equal(el.shadowRoot?.querySelector("label")?.textContent?.startsWith("Message"), true);
  });
});
