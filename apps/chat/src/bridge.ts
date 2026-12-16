import { createStreamParser } from "@bae6-chat/protocol";
import {
  AuthnUnavailableError,
  type ConversationStore,
  LimitError,
  NotFoundError,
  readBounded,
  type Session,
  TooLargeError,
  UnauthenticatedError,
} from "@bae6-chat/server";

const MAX_REQUEST_BYTES = 16 * 1024;
const MAX_MESSAGE_CHARS = 4000;
const MAX_HISTORY = 19;
const TITLE_CHARS = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type BridgeOptions = {
  session: Session;
  chat: (request: Request) => Promise<Response>;
  store: ConversationStore;
  origin: string;
};

type Turn = { message: string; conversationId?: string };

const failure = (status: number, code: string) =>
  new Response(JSON.stringify({ error: code }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

function parseTurn(text: string): Turn | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const { message, conversationId } = body as Record<string, unknown>;
  if (typeof message !== "string" || message === "" || message.length > MAX_MESSAGE_CHARS) {
    return null;
  }
  if (conversationId === undefined || conversationId === null) return { message };
  if (typeof conversationId !== "string" || !UUID.test(conversationId)) return null;
  return { message, conversationId };
}

/** Passes the stream through untouched and hands over the reply text only if it ended with done. */
function remember(save: (reply: string) => Promise<void>) {
  const parser = createStreamParser();
  const decoder = new TextDecoder();
  let reply = "";
  let finished = false;
  let broken = false;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      if (broken) return;
      try {
        for (const event of parser.push(decoder.decode(chunk, { stream: true }))) {
          if (event.type === "text.delta") reply += event.text;
          else if (event.type === "done") finished = true;
        }
      } catch {
        broken = true;
      }
    },
    async flush() {
      if (finished && !broken && reply !== "") await save(reply);
    },
  });
}

/** Adds `POST /chat` (the element's `{message, conversationId}`) in front of the chat handler. */
export function createBridge(options: BridgeOptions): (request: Request) => Promise<Response> {
  const origin = new URL(options.origin).origin;

  const asUser = (path: string, from: Request, init: RequestInit = {}) =>
    new Request(new URL(path, origin), {
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        origin,
        cookie: from.headers.get("cookie") ?? "",
      },
      signal: from.signal,
    });

  async function turn(request: Request): Promise<Response> {
    const input = parseTurn(await readBounded(request, MAX_REQUEST_BYTES));
    if (!input) return failure(400, "invalid_request");
    const me = await options.session.whoami(request);
    const scope = { tenant: me.tenantId, principal: me.id };
    const history = input.conversationId
      ? await options.store.messages(scope, input.conversationId)
      : [];

    const listed = await options.chat(asUser("/models", request));
    if (!listed.ok) return listed;
    const models = ((await listed.json()) as { models: { id: string }[] }).models;
    if (models.length === 0) return failure(403, "denied");

    const conversationId =
      input.conversationId ??
      (await options.store.create(scope, input.message.slice(0, TITLE_CHARS))).id;
    const messages = [
      ...history.slice(-MAX_HISTORY).map(({ role, content }) => ({ role, content })),
      { role: "user" as const, content: input.message },
    ];
    const reply = await options.chat(
      asUser("/messages", request, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: models[0]?.id, messages }),
      }),
    );
    if (!reply.body || !reply.headers.get("content-type")?.startsWith("text/event-stream")) {
      return reply;
    }

    const headers = new Headers(reply.headers);
    headers.set("x-conversation-id", conversationId);
    const save = async (text: string) => {
      try {
        await options.store.append(scope, conversationId, { role: "user", content: input.message });
        await options.store.append(scope, conversationId, { role: "assistant", content: text });
      } catch (error) {
        console.error("conversation turn was not saved", error);
      }
    };
    return new Response(reply.body.pipeThrough(remember(save)), { status: reply.status, headers });
  }

  return async (request) => {
    const { pathname } = new URL(request.url);
    if (request.method !== "POST" || pathname !== "/chat") return options.chat(request);
    if (request.headers.get("origin") !== origin) return failure(403, "forbidden");
    try {
      return await turn(request);
    } catch (err) {
      if (err instanceof UnauthenticatedError) return failure(401, "unauthenticated");
      if (err instanceof AuthnUnavailableError) return failure(503, "authn_unavailable");
      if (err instanceof TooLargeError) return failure(413, "too_large");
      if (err instanceof NotFoundError) return failure(404, "not_found");
      if (err instanceof LimitError) return failure(409, "limit");
      throw err;
    }
  };
}
