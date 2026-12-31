import { maskCredentials } from "~/lib/credentialMasking";
import type { EventData } from "./trajectory";

export type ExportEvent = EventData & { turn: number; role: string };
export type ExportFormat = "json" | "jsonl" | "markdown";

const EXPORT_FORMAT_VERSION = 1;
const EXPORT_FORMAT_NAME = "r3code-trajectory";

const REDACTED = "[redacted]";
const MAX_JSON_DEPTH = 24;

// Key names whose string values are credentials, wherever they nest.
const SECRET_KEY =
  /pass(word|wd)?|secret|token|api[-_]?key|authorization|cookie|session[-_]?id|credential|private[-_]?key/i;
// Keys whose whole value is an environment dump, so the value is never worth keeping.
const ENV_KEY = /^(env|environment|envvars|process\.env)$/i;

const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

// Matches `token: "x"`, `"password"=x`, `api_key = y` inside prose or unparsed text.
const EMBEDDED_SECRET =
  /((?:pass(?:word|wd)?|secret|token|api[-_]?key|authorization|cookie|private[-_]?key)["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&}\]]+)/gi;
const HOME_PATH =
  /\/Users\/[^/\s"'`]+|\/home\/[^/\s"'`]+|\/root(?=[/\s"'`]|$)|[A-Za-z]:\\Users\\[^\\\s"'`]+/g;
const ENV_ASSIGNMENT = /^(\s*(?:export\s+)?)([A-Z][A-Z0-9_]{1,})=.*$/gm;

interface Masks {
  redact: boolean;
  hideHome?: boolean;
  hideEnv?: boolean;
}
const defaults = { redact: true };
function redactText(text: string, masks: Masks = defaults): string {
  let out = (masks.hideHome ?? masks.redact) ? text.replace(HOME_PATH, "~") : text;
  if (masks.redact) {
    out = maskCredentials(out);
    for (const pattern of SECRET_VALUE_PATTERNS) out = out.replace(pattern, REDACTED);
    out = out.replace(EMBEDDED_SECRET, (_match, key: string) => `${key}${REDACTED}`);
  }
  if (!(masks.hideEnv ?? masks.redact)) return out;
  return out.replace(
    ENV_ASSIGNMENT,
    (_match, lead: string, name: string) => `${lead}${name}=${REDACTED}`,
  );
}

function parseJsonLike(text: string): unknown {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function redactValue(value: unknown, depth: number, masks: Masks): unknown {
  if (depth > MAX_JSON_DEPTH) return "[truncated]";
  if (typeof value === "string") {
    const parsed = parseJsonLike(value);
    if (parsed !== undefined) return JSON.stringify(redactValue(parsed, depth + 1, masks));
    return redactText(value, masks);
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1, masks));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = Object.create(null);
    for (const [key, child] of Object.entries(value)) {
      if ((masks.hideEnv ?? masks.redact) && ENV_KEY.test(key)) out[key] = REDACTED;
      else if (
        masks.redact &&
        SECRET_KEY.test(key) &&
        (typeof child === "string" || typeof child === "object")
      )
        out[key] = REDACTED;
      else out[key] = redactValue(child, depth + 1, masks);
    }
    return out;
  }
  return value;
}

/** Redacts a stored string. JSON inside it, at any depth, is parsed and redacted as data. */
export function redactField(text: string, masks: Masks = defaults): string {
  const parsed = parseJsonLike(text);
  if (parsed === undefined) return redactText(text, masks);
  return JSON.stringify(redactValue(parsed, 0, masks));
}

export interface ExportOptions extends Masks {
  format: ExportFormat;
  /** Tool results are large and often hold file contents, so they are off by default. */
  includeToolOutput: boolean;
}

export interface ExportRecord {
  id: string;
  turn: number;
  role: string;
  type: string;
  name: string;
  status: string;
  startedAt: string | null;
  durationMs: number | null;
  text: string;
  payload: string;
  result?: string;
  exitCode?: number;
}

export function toExportRecords(
  events: readonly ExportEvent[],
  options: Masks & Pick<ExportOptions, "includeToolOutput">,
): ExportRecord[] {
  const scrub = (value: string) =>
    options.redact || options.hideHome || options.hideEnv ? redactField(value, options) : value;
  return events.map((event) => {
    const record: ExportRecord = {
      id: event.id,
      turn: event.turn,
      role: event.role,
      type: event.type,
      name: scrub(event.name),
      status: event.status,
      startedAt: event.startedAt || null,
      durationMs: event.durationMs,
      text: scrub(event.text),
      payload: scrub(event.payload),
    };
    if (options.includeToolOutput) record.result = scrub(event.result);
    if (event.exitCode != null) record.exitCode = event.exitCode;
    return record;
  });
}

function fenceFor(body: string) {
  let longest = 0;
  for (const match of body.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  return "`".repeat(Math.max(3, longest + 1));
}

function markdownBlock(body: string) {
  const fence = fenceFor(body);
  return `${fence}text\n${body}\n${fence}`;
}

function toMarkdown(records: readonly ExportRecord[], redacted: boolean): string {
  const lines = [
    `# ${EXPORT_FORMAT_NAME}`,
    "",
    `Format version ${EXPORT_FORMAT_VERSION}. ${redacted ? "Secret masking enabled." : "Secret masking disabled."}`,
  ];
  let turn: number | null = null;
  for (const record of records) {
    if (record.turn !== turn) {
      turn = record.turn;
      lines.push("", `## Turn ${turn}`);
    }
    const label = record.name ? `${record.role}: ${record.name}` : record.role;
    const status = record.status && record.status !== "completed" ? ` (${record.status})` : "";
    lines.push("", `### ${label}${status}`);
    if (record.text) lines.push("", record.text);
    if (record.payload) lines.push("", "Input", "", markdownBlock(record.payload));
    if (record.result !== undefined && record.result !== "")
      lines.push("", "Output", "", markdownBlock(record.result));
  }
  return lines.join("\n") + "\n";
}

/** Serializes events in a redacted, versioned form. Only the chosen format is produced. */
export function serializeExport(events: readonly ExportEvent[], options: ExportOptions): string {
  const records = toExportRecords(events, options);
  if (options.format === "jsonl") {
    return records.map((record) => JSON.stringify(record)).join("\n") + "\n";
  }
  if (options.format === "markdown") return toMarkdown(records, options.redact);
  return (
    JSON.stringify(
      {
        format: EXPORT_FORMAT_NAME,
        version: EXPORT_FORMAT_VERSION,
        redacted: options.redact,
        homePathsHidden: options.hideHome ?? options.redact,
        environmentHidden: options.hideEnv ?? options.redact,
        toolOutput: options.includeToolOutput,
        events: records,
      },
      null,
      2,
    ) + "\n"
  );
}

export const EXPORT_MIME: Record<ExportFormat, string> = {
  json: "application/json",
  jsonl: "application/x-ndjson",
  markdown: "text/markdown",
};

const EXPORT_EXTENSION: Record<ExportFormat, string> = {
  json: "json",
  jsonl: "jsonl",
  markdown: "md",
};

export function exportFileName(format: ExportFormat, now: Date): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `${EXPORT_FORMAT_NAME}-${stamp}.${EXPORT_EXTENSION[format]}`;
}
