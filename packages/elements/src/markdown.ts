const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const INLINE = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

function safeHref(raw: string): string | undefined {
  try {
    const url = new URL(raw);
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function renderInline(text: string, doc: Document, parent: Node): void {
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    parent.appendChild(doc.createTextNode(text.slice(last, match.index)));
    last = match.index + match[0].length;
    const [, code, bold, italic, label, target] = match;
    if (code !== undefined) {
      const el = doc.createElement("code");
      el.textContent = code;
      parent.appendChild(el);
    } else if (bold !== undefined) {
      const el = doc.createElement("strong");
      el.textContent = bold;
      parent.appendChild(el);
    } else if (italic !== undefined) {
      const el = doc.createElement("em");
      el.textContent = italic;
      parent.appendChild(el);
    } else {
      const href = safeHref(target as string);
      if (href === undefined) {
        parent.appendChild(doc.createTextNode(match[0]));
      } else {
        const el = doc.createElement("a");
        el.href = href;
        el.rel = "noopener noreferrer";
        el.textContent = label as string;
        parent.appendChild(el);
      }
    }
  }
  parent.appendChild(doc.createTextNode(text.slice(last)));
}

function codeBlock(lines: string[], doc: Document): HTMLElement {
  const pre = doc.createElement("pre");
  const code = doc.createElement("code");
  code.textContent = lines.join("\n");
  pre.appendChild(code);
  return pre;
}

/**
 * Renders paragraphs, fenced code, `code`, **bold**, *italic* and http(s)/mailto links.
 * Everything is built from DOM nodes and text, never parsed as HTML. An unclosed fence
 * renders as code so partial streamed output looks right.
 */
export function renderMarkdown(source: string, doc: Document = document): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  let paragraph: string[] = [];
  let code: string[] | undefined;

  const flush = () => {
    if (paragraph.length === 0) return;
    const p = doc.createElement("p");
    renderInline(paragraph.join("\n"), doc, p);
    fragment.appendChild(p);
    paragraph = [];
  };

  for (const line of source.split("\n")) {
    if (line.startsWith("```")) {
      if (code) {
        fragment.appendChild(codeBlock(code, doc));
        code = undefined;
      } else {
        flush();
        code = [];
      }
    } else if (code) {
      code.push(line);
    } else if (line.trim() === "") {
      flush();
    } else {
      paragraph.push(line);
    }
  }
  flush();
  if (code) fragment.appendChild(codeBlock(code, doc));
  return fragment;
}
