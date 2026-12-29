import { estimateTokens } from "./metrics";
import * as Schema from "effect/Schema";

export type ImportRole = "system" | "user" | "assistant" | "tool";
export type DatasetFormat = "r3code" | "chat" | "sharegpt" | "trajectory";

export interface ImportMessage {
  /** Position in its session, a stable React key. */
  seq: number;
  role: ImportRole;
  text: string;
  /** Tool name for a tool result, or the tools an assistant message calls. */
  name?: string;
  calls?: readonly string[];
}

export interface ImportedSession {
  id: string;
  format: DatasetFormat;
  messages: readonly ImportMessage[];
  truncated: boolean;
}

export interface ImportedDataset {
  fileName: string;
  sessions: readonly ImportedSession[];
  skippedSessions: number;
}

export const DATASET_LIMITS = {
  fileBytes: 5 * 1024 * 1024,
  lines: 20_000,
  sessions: 500,
  messagesPerSession: 2_000,
  textChars: 20_000,
} as const;

/** The message is safe to show: it never echoes file content or a raw parser error. */
export class DatasetImportError extends Schema.TaggedError<DatasetImportError>()(
  "DatasetImportError",
  {
    message: Schema.String,
  },
) {}

const ACCEPTED_EXTENSION = /\.(json|jsonl|ndjson)$/i;
const LINE_DELIMITED = /\.(jsonl|ndjson)$/i;
const ID_KEYS = ["id", "instance_id", "session_id", "conversation_id"] as const;
const SESSION_LIST_KEYS = ["events", "messages", "conversations", "trajectory", "history"] as const;

type Json = unknown;
type Draft = Omit<ImportMessage, "seq">;
type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function clip(text: string) {
  return text.length > DATASET_LIMITS.textChars
    ? { text: text.slice(0, DATASET_LIMITS.textChars), truncated: true }
    : { text, truncated: false };
}

function textOf(content: Json): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if (isObj(part) && typeof part.text === "string") return part.text;
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

const ROLE: Record<string, ImportRole> = {
  system: "system",
  developer: "system",
  user: "user",
  human: "user",
  assistant: "assistant",
  thinking: "assistant",
  gpt: "assistant",
  model: "assistant",
  tool: "tool",
  function: "tool",
  observation: "tool",
};

function callNames(record: Obj): string[] {
  if (!Array.isArray(record.tool_calls)) return [];
  return record.tool_calls.flatMap((call) => {
    if (!isObj(call)) return [];
    const fn = isObj(call.function) ? call.function : call;
    return typeof fn.name === "string" ? [fn.name] : [];
  });
}

/** Maps one message-shaped record (chat, ShareGPT, or trajectory) to a message. */
function messageOf(record: Obj): Draft | null {
  const roleKey = typeof record.role === "string" ? record.role : record.from;
  const role = typeof roleKey === "string" ? ROLE[roleKey.toLowerCase()] : undefined;
  if (!role) return null;
  const body = record.content ?? record.value ?? record.text ?? "";
  const name = typeof record.name === "string" ? record.name : undefined;
  const calls = callNames(record);
  return {
    role,
    text: textOf(body),
    ...(name ? { name } : {}),
    ...(calls.length ? { calls } : {}),
  };
}

/** SWE-agent style step: a thought and action from the model, then an observation from the tool. */
function trajectoryMessages(step: Obj): Draft[] {
  const direct = messageOf(step);
  if (direct) return [direct];
  const out: Draft[] = [];
  const action = typeof step.action === "string" ? step.action : "";
  const thought = typeof step.thought === "string" ? step.thought : "";
  if (action || thought) {
    const name = action.split(/\s+/)[0] || undefined;
    out.push({
      role: "assistant",
      text: [thought, action].filter(Boolean).join("\n"),
      calls: name ? [name] : [],
    });
  }
  if (typeof step.observation === "string") out.push({ role: "tool", text: step.observation });
  return out;
}

function sessionId(record: Obj, fallback: string) {
  for (const key of ID_KEYS) {
    const value = record[key];
    if (typeof value === "string" && value) return value.slice(0, 120);
  }
  return fallback;
}

/** A file or record that holds one session. Returns null when it holds no recognised messages. */
function sessionFromRecord(record: Obj, fallback: string): ImportedSession | null {
  let format: DatasetFormat | null = null;
  let messages: Draft[] = [];
  let truncated = false;
  if (record.format === "r3code-trajectory" && Array.isArray(record.events)) {
    format = "r3code";
    messages = record.events.flatMap((event) => (isObj(event) ? eventMessages(event) : []));
  } else if (Array.isArray(record.conversations)) {
    format = "sharegpt";
    messages = record.conversations.flatMap((item) => (isObj(item) ? messageList(item) : []));
  } else if (Array.isArray(record.messages)) {
    format = "chat";
    messages = record.messages.flatMap((item) => (isObj(item) ? messageList(item) : []));
  } else if (Array.isArray(record.trajectory) || Array.isArray(record.history)) {
    format = "trajectory";
    const steps = Array.isArray(record.trajectory) ? record.trajectory : record.history;
    messages = (steps as Json[]).flatMap((step) => (isObj(step) ? trajectoryMessages(step) : []));
  }
  if (!format || messages.length === 0) return null;
  if (messages.length > DATASET_LIMITS.messagesPerSession) {
    messages = messages.slice(0, DATASET_LIMITS.messagesPerSession);
    truncated = true;
  }
  const clipped = messages.map((message, seq) => {
    const { text, truncated: cut } = clip(message.text);
    if (cut) truncated = true;
    return { ...message, seq, text };
  });
  return { id: sessionId(record, fallback), format, messages: clipped, truncated };
}

function messageList(item: Obj): Draft[] {
  const message = messageOf(item);
  return message ? [message] : [];
}

/** An exported event carries its own role and type, so it reads as a message on its own. */
function eventMessages(event: Obj): Draft[] {
  const role = typeof event.role === "string" ? ROLE[event.role.toLowerCase()] : undefined;
  if (!role) return [];
  const text = typeof event.text === "string" ? event.text : "";
  const name = typeof event.name === "string" ? event.name : "";
  const parts = [text];
  if (typeof event.payload === "string" && event.payload) parts.push(event.payload);
  if (typeof event.result === "string" && event.result) parts.push(event.result);
  return [{ role, text: parts.join("\n"), ...(name ? { name } : {}) }];
}

function isEvent(value: Obj) {
  return typeof value.type === "string" && typeof value.role === "string" && "turn" in value;
}

function parseLines(text: string): Json[] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (lines.length > DATASET_LIMITS.lines) {
    throw new DatasetImportError({
      message: `This file has more than ${DATASET_LIMITS.lines.toLocaleString()} lines.`,
    });
  }
  return lines.map((line, index) => {
    try {
      return JSON.parse(line) as Json;
    } catch {
      throw new DatasetImportError({ message: `Line ${index + 1} is not valid JSON.` });
    }
  });
}

/**
 * Reads one local JSON or JSONL file into sessions. Nothing is stored; the caller keeps the
 * result in memory only. Errors are safe to display.
 */
export function parseDataset(fileName: string, text: string, byteSize: number): ImportedDataset {
  if (!ACCEPTED_EXTENSION.test(fileName)) {
    throw new DatasetImportError({ message: "Choose a .json, .jsonl or .ndjson file." });
  }
  if (byteSize > DATASET_LIMITS.fileBytes) {
    throw new DatasetImportError({ message: "This file is larger than 5 MB." });
  }
  let values: Json[];
  if (LINE_DELIMITED.test(fileName)) {
    values = parseLines(text);
  } else {
    try {
      values = [JSON.parse(text) as Json];
    } catch {
      throw new DatasetImportError({ message: "This file is not valid JSON." });
    }
  }

  const sessions: ImportedSession[] = [];
  let skipped = 0;
  const loose: Obj[] = [];
  const add = (session: ImportedSession | null) => {
    if (!session || sessions.length >= DATASET_LIMITS.sessions) {
      skipped++;
      return;
    }
    const taken = sessions.some((item) => item.id === session.id);
    sessions.push(taken ? { ...session, id: `${session.id} #${sessions.length + 1}` } : session);
  };

  for (const value of values) {
    if (Array.isArray(value)) {
      // A bare array is one conversation when its items are messages, otherwise a list of sessions.
      const items = value.filter(isObj);
      if (items.length && items.every(isEvent)) {
        add(sessionFromRecord({ format: "r3code-trajectory", events: items }, "events"));
      } else if (items.some((item) => messageOf(item) !== null)) {
        const key = items.some((item) => "from" in item) ? "conversations" : "messages";
        add(sessionFromRecord({ [key]: items }, `session-${sessions.length + 1}`));
      } else {
        for (const item of items) add(sessionFromRecord(item, `session-${sessions.length + 1}`));
      }
    } else if (isObj(value)) {
      if (LINE_DELIMITED.test(fileName) && isEvent(value)) {
        loose.push(value);
        continue;
      }
      if (SESSION_LIST_KEYS.some((key) => Array.isArray(value[key])) || value.format) {
        add(sessionFromRecord(value, `session-${sessions.length + 1}`));
      } else {
        add(null);
      }
    } else {
      add(null);
    }
  }
  if (loose.length) {
    add(sessionFromRecord({ format: "r3code-trajectory", events: loose }, "events"));
  }
  if (sessions.length === 0) {
    throw new DatasetImportError({
      message: "No chat, ShareGPT, trajectory or R3Code sessions were found in this file.",
    });
  }
  return { fileName, sessions, skippedSessions: skipped };
}

export interface SessionSummary {
  messages: number;
  userTurns: number;
  toolCalls: number;
  estimatedTokens: number;
  byRole: Record<ImportRole, number>;
  firstUserText: string;
}

const emptyByRole = (): Record<ImportRole, number> => ({
  system: 0,
  user: 0,
  assistant: 0,
  tool: 0,
});

// A tool result is not a second invocation. Pair it with a preceding request
// when the transcript has both, including unnamed SWE observations.
function observedCalls(session: ImportedSession) {
  const names: string[] = [];
  const pending: string[] = [];
  for (const message of session.messages) {
    if (message.role === "user") pending.length = 0;
    for (const name of message.calls ?? []) {
      names.push(name);
      pending.push(name);
    }
    if (message.role !== "tool") continue;
    const index = message.name ? pending.indexOf(message.name) : pending.length ? 0 : -1;
    if (index >= 0) pending.splice(index, 1);
    else names.push(message.name ?? "tool");
  }
  return names;
}

export function summarizeSession(session: ImportedSession): SessionSummary {
  const byRole = emptyByRole();
  const toolCalls = observedCalls(session).length;
  let tokens = 0;
  let firstUserText = "";
  for (const message of session.messages) {
    byRole[message.role]++;
    tokens += estimateTokens(message.text);
    if (message.role === "user" && !firstUserText) firstUserText = message.text;
  }
  return {
    messages: session.messages.length,
    userTurns: byRole.user,
    toolCalls,
    estimatedTokens: tokens,
    byRole,
    firstUserText: firstUserText.slice(0, 160),
  };
}

export interface DatasetSummary {
  sessions: number;
  messages: number;
  userTurns: number;
  toolCalls: number;
  estimatedTokens: number;
  byRole: Record<ImportRole, number>;
  topTools: readonly { name: string; count: number }[];
}

export function summarizeDataset(sessions: readonly ImportedSession[]): DatasetSummary {
  const byRole = emptyByRole();
  const tools = new Map<string, number>();
  let messages = 0;
  let toolCalls = 0;
  let estimatedTokens = 0;
  for (const session of sessions) {
    for (const message of session.messages) {
      messages++;
      byRole[message.role]++;
      estimatedTokens += estimateTokens(message.text);
    }
    for (const name of observedCalls(session)) {
      toolCalls++;
      tools.set(name, (tools.get(name) ?? 0) + 1);
    }
  }
  const topTools = [...tools]
    .map(([name, count]) => ({ name, count }))
    .toSorted((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 10);
  return {
    sessions: sessions.length,
    messages,
    userTurns: byRole.user,
    toolCalls,
    estimatedTokens,
    byRole,
    topTools,
  };
}
