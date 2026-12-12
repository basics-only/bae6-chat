import { Bae6Chat } from "./chat.ts";
import { Bae6Composer } from "./composer.ts";
import { Bae6Messages } from "./messages.ts";

export { Bae6Chat, MAX_REPLY_CHARS, STREAM_TIMEOUT_MS } from "./chat.ts";
export { Bae6Composer, MAX_INPUT_CHARS, type SendDetail } from "./composer.ts";
export { renderMarkdown } from "./markdown.ts";
export { Bae6Messages, type ChatMessage } from "./messages.ts";

export function defineElements(): void {
  customElements.define("bae6-messages", Bae6Messages);
  customElements.define("bae6-composer", Bae6Composer);
  customElements.define("bae6-chat", Bae6Chat);
}
