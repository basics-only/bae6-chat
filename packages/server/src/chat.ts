import {
  type ChatEvent,
  type ErrorCode,
  encodeEvent,
  MAX_EVENTS_PER_STREAM,
  PROTOCOL_VERSION,
} from "@bae6-chat/protocol";
import { readBounded, TooLargeError } from "./bounded.ts";
import { AuthnUnavailableError, type Session, UnauthenticatedError } from "./session.ts";

const AI_AUDIENCE = "bae6-ai";
const MODEL_ID = /^[A-Za-z0-9_@.+|-]{1,256}$/;
const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_MESSAGES = 20;
const MAX_MESSAGE_CHARS = 4000;
const MAX_REPLY_TOKENS = 1024;
const MAX_REPLY_CHARS = 32_768;
const MAX_UPSTREAM_FRAME_CHARS = 64 * 1024;
const MAX_REFUSAL_BYTES = 16 * 1024;
const MAX_MODELS_BYTES = 256 * 1024;
const MAX_MODELS = 200;
const MAX_ERROR_MESSAGE_CHARS = 500;
const MODELS_TIMEOUT_MS = 5000;
const DEFAULT_STREAM_TIMEOUT_MS = 60_000;

export class GatewayUnavailableError extends Error {}

export type ChatOptions = {
  session: Session;
  /** The chat app's own origin; writes from any other origin are refused. */
  origin: string;
  aiUrl: string;
  /** Longest a reply may take, counted from the request. */
  streamTimeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export type ChatMessage = { role: "user" | "assistant"; content: string };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const failure = (status: number, code: string) => json(status, { error: code });

const errorEvent = (code: ErrorCode, message: string): ChatEvent => ({
  v: PROTOCOL_VERSION,
  type: "error",
  code,
  message,
});

function parseRequest(text: string): { model: string; messages: ChatMessage[] } | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) return null;
  const { model, messages } = body as Record<string, unknown>;
  if (typeof model !== "string" || !MODEL_ID.test(model)) return null;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) {
    return null;
  }
  const parsed: ChatMessage[] = [];
  for (const entry of messages) {
    if (typeof entry !== "object" || entry === null) return null;
    const { role, content } = entry as Record<string, unknown>;
    if (
      (role !== "user" && role !== "assistant") ||
      typeof content !== "string" ||
      content === "" ||
      content.length > MAX_MESSAGE_CHARS
    ) {
      return null;
    }
    parsed.push({ role, content });
  }
  return parsed.at(-1)?.role === "user" ? { model, messages: parsed } : null;
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

const refusalCode = (status: number): ErrorCode => {
  if (status === 403) return "denied";
  if (status === 402 || status === 429) return "limit";
  if (status === 400 || status === 404 || status === 409) return "invalid_request";
  return "unavailable";
};

const FALLBACK_MESSAGE: Record<ErrorCode, string> = {
  denied: "You are not allowed to use this model.",
  limit: "A usage limit was reached.",
  invalid_request: "The request was not accepted.",
  unavailable: "The AI gateway is unavailable.",
  internal: "Something went wrong.",
};

function refusal(status: number, body: Record<string, unknown> | undefined): ChatEvent {
  const code = refusalCode(status);
  const message = body?.message;
  const safe =
    typeof message === "string" && message !== ""
      ? message.slice(0, MAX_ERROR_MESSAGE_CHARS)
      : FALLBACK_MESSAGE[code];
  return errorEvent(code, safe);
}

/** Relays gateway chunks as protocol events; always ends with exactly one done or error. */
async function* relay(upstream: Response, deadline: AbortSignal): AsyncGenerator<ChatEvent> {
  const decoder = new TextDecoder();
  let buffer = "";
  let replyChars = 0;
  let events = 0;
  try {
    for await (const chunk of upstream.body as ReadableStream<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() as string;
      if (buffer.length > MAX_UPSTREAM_FRAME_CHARS) {
        yield errorEvent("unavailable", FALLBACK_MESSAGE.unavailable);
        return;
      }
      for (const frame of frames) {
        if (!frame.startsWith("data: ")) continue;
        const data = frame.slice("data: ".length);
        if (data === "[DONE]") {
          yield { v: PROTOCOL_VERSION, type: "done" };
          return;
        }
        const parsed = parseJson(data);
        if (!parsed) {
          yield errorEvent("unavailable", FALLBACK_MESSAGE.unavailable);
          return;
        }
        if ("error" in parsed) {
          const error = parsed.error as Record<string, unknown> | undefined;
          yield refusal(502, error);
          return;
        }
        const delta = (parsed.choices as { delta?: { content?: unknown } }[] | undefined)?.[0]
          ?.delta?.content;
        if (typeof delta !== "string" || delta === "") continue;
        replyChars += delta.length;
        if (replyChars > MAX_REPLY_CHARS || ++events >= MAX_EVENTS_PER_STREAM) {
          yield errorEvent("limit", "The reply was cut off at its length limit.");
          return;
        }
        yield { v: PROTOCOL_VERSION, type: "text.delta", text: delta };
      }
    }
    yield errorEvent("unavailable", "The reply ended early.");
  } catch {
    yield deadline.aborted
      ? errorEvent("limit", "The reply took too long.")
      : errorEvent("unavailable", FALLBACK_MESSAGE.unavailable);
  } finally {
    await upstream.body?.cancel().catch(() => {});
  }
}

function toStream(events: AsyncGenerator<ChatEvent>, abort: () => void) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await events.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(encodeEvent(value)));
    },
    cancel() {
      abort();
    },
  });
}

const stream = (events: AsyncGenerator<ChatEvent>, abort: () => void) =>
  new Response(toStream(events, abort), {
    status: 200,
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });

export function createChat(options: ChatOptions): (request: Request) => Promise<Response> {
  const aiUrl = new URL(options.aiUrl);
  const chatOrigin = new URL(options.origin).origin;
  const fetchImpl = options.fetchImpl ?? fetch;
  const streamTimeoutMs = options.streamTimeoutMs ?? DEFAULT_STREAM_TIMEOUT_MS;

  async function models(request: Request): Promise<Response> {
    const token = await options.session.tokenFor(request, AI_AUDIENCE);
    let res: Response;
    let text: string;
    try {
      res = await fetchImpl(new URL("/v1/models", aiUrl), {
        headers: { authorization: `Bearer ${token}` },
        redirect: "manual",
        signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
      });
      text = await readBounded(res, MAX_MODELS_BYTES);
    } catch {
      throw new GatewayUnavailableError("gateway unreachable");
    }
    if (res.status === 401) throw new UnauthenticatedError();
    if (res.status === 403) return failure(403, "denied");
    const data = parseJson(text)?.data;
    if (!res.ok || !Array.isArray(data)) throw new GatewayUnavailableError("unusable model list");
    const listed = data
      .filter(
        (entry): entry is { id: string; capabilities?: { operations?: unknown } } =>
          typeof entry?.id === "string" && MODEL_ID.test(entry.id),
      )
      .filter((entry) => {
        const operations = entry.capabilities?.operations;
        return Array.isArray(operations) && operations.includes("chat_stream");
      })
      .slice(0, MAX_MODELS)
      .map((entry) => ({ id: entry.id }));
    return json(200, { models: listed });
  }

  async function messages(request: Request): Promise<Response> {
    const token = await options.session.tokenFor(request, AI_AUDIENCE);
    let text: string;
    try {
      text = await readBounded(request, MAX_REQUEST_BYTES);
    } catch (err) {
      if (err instanceof TooLargeError) return failure(413, "too_large");
      throw err;
    }
    const input = parseRequest(text);
    if (!input) return failure(400, "invalid_request");

    const abort = new AbortController();
    const deadline = AbortSignal.timeout(streamTimeoutMs);
    const stop = AbortSignal.any([abort.signal, request.signal, deadline]);
    let upstream: Response;
    try {
      upstream = await fetchImpl(new URL("/v1/chat/completions", aiUrl), {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ ...input, max_tokens: MAX_REPLY_TOKENS, stream: true }),
        redirect: "manual",
        signal: stop,
      });
    } catch {
      abort.abort();
      return stream(
        (async function* () {
          yield deadline.aborted
            ? errorEvent("limit", "The reply took too long.")
            : errorEvent("unavailable", FALLBACK_MESSAGE.unavailable);
        })(),
        () => {},
      );
    }
    if (upstream.status === 401) {
      await upstream.body?.cancel();
      throw new UnauthenticatedError();
    }
    if (!upstream.ok) {
      const body = parseJson(await readBounded(upstream, MAX_REFUSAL_BYTES).catch(() => ""));
      return stream(
        (async function* () {
          yield refusal(upstream.status, body);
        })(),
        () => {},
      );
    }
    return stream(relay(upstream, deadline), () => abort.abort());
  }

  return async (request) => {
    const url = new URL(request.url);
    try {
      if (request.method === "GET" && url.pathname === "/models") return await models(request);
      if (request.method === "POST" && url.pathname === "/messages") {
        if (request.headers.get("origin") !== chatOrigin) return failure(403, "forbidden");
        return await messages(request);
      }
      return failure(404, "not_found");
    } catch (err) {
      if (err instanceof UnauthenticatedError) return failure(401, "unauthenticated");
      if (err instanceof AuthnUnavailableError) return failure(503, "authn_unavailable");
      if (err instanceof GatewayUnavailableError) return failure(503, "gateway_unavailable");
      throw err;
    }
  };
}
