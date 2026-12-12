import { renderMarkdown } from "./markdown.ts";

export type ChatMessage = { role: "user" | "assistant" | "error"; content: string };

const AUTHOR = { user: "You", assistant: "Assistant", error: "Error" } as const;

const STYLE = `
  :host { display: block; }
  [role="log"] { display: flex; flex-direction: column; gap: var(--bae6-gap, 0.75rem); overflow-y: auto; max-height: 100%; }
  article { padding: 0.5rem 0.75rem; border-radius: var(--bae6-radius, 0.5rem); background: var(--bae6-assistant-bg, #f1f3f5); color: var(--bae6-fg, inherit); }
  article[data-role="user"] { background: var(--bae6-user-bg, #dbe9ff); }
  article[data-role="error"] { background: var(--bae6-error-bg, #ffe3e3); }
  .author { font-weight: 600; font-size: 0.8em; }
  .body p { margin: 0.25rem 0; white-space: pre-wrap; }
  .body pre { overflow-x: auto; padding: 0.5rem; background: rgba(0, 0, 0, 0.06); }
`;

export class Bae6Messages extends HTMLElement {
  #log: HTMLElement | undefined;
  #rendered: string[] = [];

  connectedCallback(): void {
    if (this.#log) return;
    const root = this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const log = document.createElement("div");
    log.setAttribute("role", "log");
    log.setAttribute("aria-live", "polite");
    log.setAttribute("aria-label", "Conversation");
    log.tabIndex = 0;
    log.setAttribute("part", "log");
    root.append(style, log);
    this.#log = log;
  }

  /** Re-renders only the messages whose role or content changed. */
  set messages(messages: readonly ChatMessage[]) {
    const log = this.#log;
    if (!log) throw new Error("bae6-messages must be connected before messages are set");
    messages.forEach((message, index) => {
      const key = `${message.role}\0${message.content}`;
      if (this.#rendered[index] === key) return;
      const article = this.#article(log, index, message);
      article.setAttribute("data-role", message.role);
      article.setAttribute("part", `message ${message.role}`);
      const body = article.querySelector(".body") as HTMLElement;
      body.replaceChildren(renderMarkdown(message.content, document));
      (article.querySelector(".author") as HTMLElement).textContent = AUTHOR[message.role];
      this.#rendered[index] = key;
    });
    while (log.children.length > messages.length) log.lastElementChild?.remove();
    this.#rendered.length = messages.length;
    log.scrollTop = log.scrollHeight;
  }

  #article(log: HTMLElement, index: number, message: ChatMessage): HTMLElement {
    const existing = log.children[index] as HTMLElement | undefined;
    if (existing?.getAttribute("data-role") === message.role) return existing;
    const article = document.createElement("article");
    const author = document.createElement("div");
    author.className = "author";
    author.setAttribute("part", "author");
    const body = document.createElement("div");
    body.className = "body";
    if (message.role === "error") article.setAttribute("role", "alert");
    article.append(author, body);
    if (existing) existing.replaceWith(article);
    else log.appendChild(article);
    return article;
  }
}
