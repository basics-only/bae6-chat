import { createStreamParser, ProtocolError } from "@bae6-chat/protocol";
import type { Bae6Composer, SendDetail } from "./composer.ts";
import type { Bae6Messages, ChatMessage } from "./messages.ts";

export const STREAM_TIMEOUT_MS = 120_000;
export const MAX_REPLY_CHARS = 200_000;

const HTTP_ERRORS: Record<number, string> = {
  401: "Your session has ended. Please sign in again.",
  403: "You are not allowed to do that.",
  429: "Too many requests. Please wait a moment.",
  503: "The service is unavailable. Please try again shortly.",
};

const STYLE = `
  :host { display: flex; flex-direction: column; gap: 0.75rem; }
  bae6-messages { flex: 1; min-height: 0; }
`;

/**
 * Posts `{ message, conversationId? }` to its `endpoint` and renders the SSE reply.
 * Fires `bae6-error` with the underlying error when a request or stream fails.
 */
export class Bae6Chat extends HTMLElement {
  fetchImpl: typeof fetch = (input, init) => fetch(input, init);
  #messages: ChatMessage[] = [];
  #messagesEl: Bae6Messages | undefined;
  #composer: Bae6Composer | undefined;
  #abort: AbortController | undefined;

  connectedCallback(): void {
    if (this.#messagesEl) return;
    const root = this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const messages = document.createElement("bae6-messages") as Bae6Messages;
    messages.setAttribute("part", "messages");
    const composer = document.createElement("bae6-composer") as Bae6Composer;
    composer.setAttribute("part", "composer");
    root.append(style, messages, composer);
    composer.addEventListener("bae6-send", (event) => {
      event.stopPropagation();
      void this.#send((event as CustomEvent<SendDetail>).detail.text);
    });
    this.#messagesEl = messages;
    this.#composer = composer;
  }

  disconnectedCallback(): void {
    this.#abort?.abort();
  }

  #render(): void {
    if (this.#messagesEl) this.#messagesEl.messages = this.#messages;
  }

  async #send(text: string): Promise<void> {
    const endpoint = this.getAttribute("endpoint");
    const reply: ChatMessage = { role: "assistant", content: "" };
    this.#messages.push({ role: "user", content: text }, reply);
    this.#render();
    (this.#composer as Bae6Composer).disabled = true;

    const abort = new AbortController();
    this.#abort = abort;
    const timer = setTimeout(() => abort.abort(), STREAM_TIMEOUT_MS);
    try {
      if (!endpoint) throw new Error("bae6-chat needs an endpoint attribute");
      await this.#stream(endpoint, text, reply, abort.signal);
    } catch (error) {
      this.#fail(error);
    } finally {
      clearTimeout(timer);
      this.#abort = undefined;
      if (reply.content === "") this.#messages.splice(this.#messages.indexOf(reply), 1);
      this.#render();
      (this.#composer as Bae6Composer).disabled = false;
    }
  }

  async #stream(
    endpoint: string,
    text: string,
    reply: ChatMessage,
    signal: AbortSignal,
  ): Promise<void> {
    const conversationId = this.getAttribute("conversation-id") ?? undefined;
    const response = await this.fetchImpl(endpoint, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", accept: "text/event-stream" },
      body: JSON.stringify({ message: text, conversationId }),
      signal,
    });
    if (!response.ok || !response.body) {
      this.#messages.push({
        role: "error",
        content: HTTP_ERRORS[response.status] ?? `The request failed (${response.status}).`,
      });
      return;
    }
    const startedId = response.headers.get("x-conversation-id");
    if (startedId) this.setAttribute("conversation-id", startedId);
    const parser = createStreamParser();
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      const chunk = done ? decoder.decode() : decoder.decode(value, { stream: true });
      for (const event of parser.push(chunk)) {
        if (event.type === "text.delta") {
          if (reply.content.length + event.text.length > MAX_REPLY_CHARS) {
            await reader.cancel();
            throw new ProtocolError("reply exceeds the display limit");
          }
          reply.content += event.text;
        } else if (event.type === "error") {
          this.#messages.push({ role: "error", content: event.message });
        }
      }
      this.#render();
      if (done) break;
    }
    parser.end();
  }

  #fail(error: unknown): void {
    this.#messages.push({
      role: "error",
      content: "The response was interrupted. Please try again.",
    });
    this.dispatchEvent(
      new CustomEvent("bae6-error", { detail: error, bubbles: true, composed: true }),
    );
  }
}
