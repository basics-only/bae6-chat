import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export type Scope = { tenant: string; principal: string };
export type Role = "user" | "assistant";
export type Message = { role: Role; content: string };
export type StoredMessage = Message & { createdAt: number };
export type Conversation = { id: string; title: string; createdAt: number; updatedAt: number };

export type StoreLimits = {
  conversationsPerPrincipal: number;
  messagesPerConversation: number;
  messageChars: number;
  titleChars: number;
};

export const DEFAULT_LIMITS: StoreLimits = {
  conversationsPerPrincipal: 100,
  messagesPerConversation: 500,
  messageChars: 65_536,
  titleChars: 200,
};

export class LimitError extends Error {}
/** Also raised for another principal's conversation, so existence is never revealed. */
export class NotFoundError extends Error {}

export interface ConversationStore {
  create(scope: Scope, title: string): Promise<Conversation>;
  list(scope: Scope): Promise<Conversation[]>;
  messages(scope: Scope, id: string): Promise<StoredMessage[]>;
  append(scope: Scope, id: string, message: Message): Promise<void>;
  remove(scope: Scope, id: string): Promise<void>;
}

const SCHEMA = `
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    tenant TEXT NOT NULL,
    principal TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS conversations_owner ON conversations (tenant, principal, updated_at);
  CREATE TABLE IF NOT EXISTS messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS messages_conversation ON messages (conversation_id, seq);
`;

export function createSqliteStore(
  path = ":memory:",
  overrides: Partial<StoreLimits> = {},
): ConversationStore {
  const limits = { ...DEFAULT_LIMITS, ...overrides };
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);

  const count = (sql: string, ...params: string[]): number =>
    (db.prepare(sql).get(...params) as { n: number }).n;

  const requireOwned = (scope: Scope, id: string) => {
    const owned = db
      .prepare("SELECT 1 FROM conversations WHERE id = ? AND tenant = ? AND principal = ?")
      .get(id, scope.tenant, scope.principal);
    if (!owned) throw new NotFoundError("conversation not found");
  };

  const inTransaction = <T>(work: () => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  return {
    async create(scope, title) {
      if (title.length > limits.titleChars) throw new LimitError("title is too long");
      return inTransaction(() => {
        const owned = count(
          "SELECT COUNT(*) AS n FROM conversations WHERE tenant = ? AND principal = ?",
          scope.tenant,
          scope.principal,
        );
        if (owned >= limits.conversationsPerPrincipal) {
          throw new LimitError("conversation limit reached");
        }
        const now = Date.now();
        const id = randomUUID();
        db.prepare(
          "INSERT INTO conversations (id, tenant, principal, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).run(id, scope.tenant, scope.principal, title, now, now);
        return { id, title, createdAt: now, updatedAt: now };
      });
    },

    async list(scope) {
      const rows = db
        .prepare(
          `SELECT id, title, created_at, updated_at FROM conversations
           WHERE tenant = ? AND principal = ? ORDER BY updated_at DESC, created_at DESC LIMIT ?`,
        )
        .all(scope.tenant, scope.principal, limits.conversationsPerPrincipal) as {
        id: string;
        title: string;
        created_at: number;
        updated_at: number;
      }[];
      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    },

    async messages(scope, id) {
      requireOwned(scope, id);
      const rows = db
        .prepare(
          "SELECT role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY seq LIMIT ?",
        )
        .all(id, limits.messagesPerConversation) as {
        role: Role;
        content: string;
        created_at: number;
      }[];
      return rows.map((row) => ({
        role: row.role,
        content: row.content,
        createdAt: row.created_at,
      }));
    },

    async append(scope, id, message) {
      if (message.content.length > limits.messageChars) throw new LimitError("message is too long");
      inTransaction(() => {
        requireOwned(scope, id);
        const stored = count("SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?", id);
        if (stored >= limits.messagesPerConversation) {
          throw new LimitError("message limit reached");
        }
        const now = Date.now();
        db.prepare(
          "INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)",
        ).run(id, message.role, message.content, now);
        db.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").run(now, id);
      });
    },

    async remove(scope, id) {
      inTransaction(() => {
        requireOwned(scope, id);
        db.prepare("DELETE FROM conversations WHERE id = ?").run(id);
      });
    },
  };
}
