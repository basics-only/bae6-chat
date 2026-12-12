import {
  AGENT_STATUSES,
  type ChatEvent,
  ERROR_CODES,
  isTerminal,
  MAX_EVENTS_PER_STREAM,
  MAX_FIELD_CHARS,
  MAX_FRAME_CHARS,
  PROTOCOL_VERSION,
  SKILL_STATES,
} from "./events.ts";

export class ProtocolError extends Error {}

type Fields = Record<string, unknown>;

const fail = (message: string): never => {
  throw new ProtocolError(message);
};

const text = (o: Fields, key: string, min = 1): string => {
  const value = o[key];
  if (typeof value !== "string") return fail(`${key} must be a string`);
  if (value.length < min) return fail(`${key} must not be empty`);
  if (value.length > MAX_FIELD_CHARS) return fail(`${key} exceeds ${MAX_FIELD_CHARS} characters`);
  return value;
};

const optionalText = (o: Fields, key: string): string | undefined =>
  o[key] === undefined ? undefined : text(o, key);

const oneOf = <T extends string>(o: Fields, key: string, allowed: readonly T[]): T => {
  const value = o[key];
  return allowed.find((candidate) => candidate === value) ?? fail(`${key} is not recognised`);
};

const flag = (o: Fields, key: string): boolean => {
  const value = o[key];
  return typeof value === "boolean" ? value : fail(`${key} must be a boolean`);
};

const object = (o: Fields, key: string): Fields => {
  const value = o[key];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return fail(`${key} must be an object`);
  }
  if (JSON.stringify(value).length > MAX_FIELD_CHARS) {
    return fail(`${key} exceeds ${MAX_FIELD_CHARS} characters`);
  }
  return value as Fields;
};

const withOptional = <T extends object>(base: T, key: string, value: string | undefined) =>
  value === undefined ? base : { ...base, [key]: value };

/** Validates untrusted JSON and returns only the known fields, so extras never leak through. */
export function parseEvent(data: string): ChatEvent {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return fail("event is not valid JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return fail("event must be an object");
  }
  const o = raw as Fields;
  if (o.v !== PROTOCOL_VERSION) return fail(`unsupported protocol version ${String(o.v)}`);
  const v = PROTOCOL_VERSION;

  switch (o.type) {
    case "text.delta":
      return { v, type: "text.delta", text: text(o, "text") };
    case "tool.call":
      return {
        v,
        type: "tool.call",
        id: text(o, "id"),
        name: text(o, "name"),
        args: object(o, "args"),
      };
    case "tool.result":
      return {
        v,
        type: "tool.result",
        id: text(o, "id"),
        ok: flag(o, "ok"),
        output: text(o, "output", 0),
      };
    case "citation":
      return withOptional(
        {
          v,
          type: "citation",
          id: text(o, "id"),
          title: text(o, "title"),
          source: text(o, "source"),
        },
        "quote",
        optionalText(o, "quote"),
      ) as ChatEvent;
    case "skill":
      return { v, type: "skill", name: text(o, "name"), state: oneOf(o, "state", SKILL_STATES) };
    case "agent.run":
      return withOptional(
        {
          v,
          type: "agent.run",
          runId: text(o, "runId"),
          status: oneOf(o, "status", AGENT_STATUSES),
        },
        "detail",
        optionalText(o, "detail"),
      ) as ChatEvent;
    case "done":
      return { v, type: "done" };
    case "error":
      return {
        v,
        type: "error",
        code: oneOf(o, "code", ERROR_CODES),
        message: text(o, "message"),
      };
    default:
      return fail(`unknown event type ${String(o.type)}`);
  }
}

/** Validates before serializing so a server bug fails loudly instead of emitting a bad frame. */
export function encodeEvent(event: ChatEvent): string {
  const data = JSON.stringify(event);
  parseEvent(data);
  return `event: ${event.type}\ndata: ${data}\n\n`;
}

function parseFrame(frame: string): ChatEvent {
  const lines = frame.split("\n");
  const name = lines.find((line) => line.startsWith("event: "))?.slice("event: ".length);
  const data = lines.filter((line) => line.startsWith("data: "));
  if (data.length !== 1) return fail("a frame needs exactly one data line");
  const event = parseEvent((data[0] as string).slice("data: ".length));
  if (name !== event.type) return fail("frame event name does not match its payload type");
  return event;
}

export type StreamParser = {
  /** Returns the events completed by this chunk. Throws on any violation. */
  push(chunk: string): ChatEvent[];
  /** Throws unless the stream already delivered its terminal event. */
  end(): void;
};

/** Incremental and bounded: frame size, event count, and exactly one terminal event, last. */
export function createStreamParser(): StreamParser {
  let buffer = "";
  let count = 0;
  let terminated = false;
  const tooLong = () => fail(`frame exceeds ${MAX_FRAME_CHARS} characters`);
  return {
    push(chunk) {
      buffer += chunk;
      const frames = buffer.split("\n\n");
      buffer = frames.pop() as string;
      if (buffer.length > MAX_FRAME_CHARS) return tooLong();
      const events: ChatEvent[] = [];
      for (const frame of frames) {
        if (frame === "") continue;
        if (frame.length > MAX_FRAME_CHARS) return tooLong();
        if (terminated) return fail("stream has events after its terminal event");
        if (++count > MAX_EVENTS_PER_STREAM) {
          return fail(`stream exceeds ${MAX_EVENTS_PER_STREAM} events`);
        }
        const event = parseFrame(frame);
        terminated = isTerminal(event);
        events.push(event);
      }
      if (terminated && buffer !== "") return fail("stream has events after its terminal event");
      return events;
    },
    end() {
      if (!terminated) fail("stream ended without done or error");
    },
  };
}

/** Parses a complete stream held in memory. */
export function parseStream(body: string): ChatEvent[] {
  const parser = createStreamParser();
  const events = parser.push(body);
  parser.end();
  return events;
}
