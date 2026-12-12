import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderMarkdown } from "./index.ts";

const render = (source: string) => {
  const host = document.createElement("div");
  host.appendChild(renderMarkdown(source));
  return host;
};

describe("renderMarkdown", () => {
  it("shows HTML in the text as literal text, not elements", () => {
    const host = render('<img src=x onerror="alert(1)"><script>alert(1)</script>');
    assert.equal(host.querySelector("img, script"), null);
    assert.match(host.textContent ?? "", /<img src=x/);
  });

  it("links http, https and mailto addresses", () => {
    const host = render(
      "[a](https://example.com/x) [b](http://example.com) [c](mailto:me@example.com)",
    );
    const hrefs = [...host.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    assert.deepEqual(hrefs, [
      "https://example.com/x",
      "http://example.com/",
      "mailto:me@example.com",
    ]);
    assert.equal(host.querySelector("a")?.getAttribute("rel"), "noopener noreferrer");
  });

  it("does not link javascript:, data: or relative targets", () => {
    const host = render(
      "[x](javascript:alert(1)) [y](data:text/html,hi) [z](/local) [w](JaVaScRiPt:alert(1))",
    );
    assert.equal(host.querySelector("a"), null);
  });

  it("renders fenced code as literal text", () => {
    const host = render("before\n\n```ts\nconst a = '<b>';\n```\n\nafter");
    assert.equal(host.querySelector("pre code")?.textContent, "const a = '<b>';");
    assert.equal(host.querySelector("b"), null);
    assert.equal(host.querySelectorAll("p").length, 2);
  });

  it("treats an unclosed fence as code so streamed output looks right", () => {
    const host = render("```\npartial");
    assert.equal(host.querySelector("pre code")?.textContent, "partial");
  });

  it("renders inline code, bold and italic", () => {
    const host = render("`a` **b** *c*");
    assert.equal(host.querySelector("code")?.textContent, "a");
    assert.equal(host.querySelector("strong")?.textContent, "b");
    assert.equal(host.querySelector("em")?.textContent, "c");
  });
});
