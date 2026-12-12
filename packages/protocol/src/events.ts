export const PROTOCOL_VERSION = 1;

export const MAX_FIELD_CHARS = 65_536;
export const MAX_FRAME_CHARS = 8 * MAX_FIELD_CHARS;
export const MAX_EVENTS_PER_STREAM = 10_000;

export const ERROR_CODES = [
  "denied",
  "limit",
  "unavailable",
  "invalid_request",
  "internal",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const SKILL_STATES = ["started", "finished"] as const;
export type SkillState = (typeof SKILL_STATES)[number];

export const AGENT_STATUSES = ["queued", "running", "succeeded", "failed", "cancelled"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

type Versioned<T extends string> = { v: typeof PROTOCOL_VERSION; type: T };

export type TextDelta = Versioned<"text.delta"> & { text: string };
export type ToolCall = Versioned<"tool.call"> & {
  id: string;
  name: string;
  args: Record<string, unknown>;
};
export type ToolResult = Versioned<"tool.result"> & { id: string; ok: boolean; output: string };
export type Citation = Versioned<"citation"> & {
  id: string;
  title: string;
  source: string;
  quote?: string;
};
export type SkillEvent = Versioned<"skill"> & { name: string; state: SkillState };
export type AgentRunEvent = Versioned<"agent.run"> & {
  runId: string;
  status: AgentStatus;
  detail?: string;
};
export type Done = Versioned<"done">;
/** `message` is always safe to show the user; for `denied` it is the denial reason. */
export type ErrorEvent = Versioned<"error"> & { code: ErrorCode; message: string };

export type ChatEvent =
  TextDelta | ToolCall | ToolResult | Citation | SkillEvent | AgentRunEvent | Done | ErrorEvent;

export type ChatEventType = ChatEvent["type"];

export const isTerminal = (event: ChatEvent): event is Done | ErrorEvent =>
  event.type === "done" || event.type === "error";
