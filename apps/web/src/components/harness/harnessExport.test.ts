import { expect, it } from "vite-plus/test";
import { redactField, serializeExport, toExportRecords, type ExportEvent } from "./harnessExport";

const event = (patch: Partial<ExportEvent>): ExportEvent =>
  ({
    id: "e1",
    runId: "r1",
    type: "command_execution",
    streaming: false,
    status: "completed",
    startedAt: null,
    completedAt: null,
    updatedAt: "2026-12-29T00:00:00.000Z",
    durationMs: null,
    text: "",
    name: "command",
    payload: "",
    result: "",
    exitCode: undefined,
    turn: 1,
    role: "TOOL",
    ...patch,
  }) as ExportEvent;

it("redacts secrets nested in JSON and embedded in prose", () => {
  const nested = redactField(
    JSON.stringify({ auth: { apiKey: "abcdefghijklmnop", note: "ok" }, maxTokens: 12 }),
  );
  expect(JSON.parse(nested)).toEqual({
    auth: { apiKey: "[redacted]", note: "ok" },
    maxTokens: 12,
  });
  const escaped = redactField(JSON.stringify({ body: JSON.stringify({ password: "hunter22" }) }));
  expect(escaped).not.toContain("hunter22");
  expect(redactField('set token: "tok_live_1234567890" and go')).toBe(
    "set token: [redacted] and go",
  );
  expect(redactField("Authorization: Bearer abcdefghijklmnop123")).not.toContain("abcdef");
  expect(redactField("key sk-abcdefghijklmnopqrstu here")).toBe("key [redacted] here");
});

it("hides home paths and environment assignments", () => {
  expect(redactField("open /Users/example/CodeSpace/t3code/x.ts")).toBe(
    "open ~/CodeSpace/t3code/x.ts",
  );
  expect(redactField("C:\\Users\\example\\a.txt")).toBe("~\\a.txt");
  expect(redactField("export OPENAI_KEY=abc123\nPATH_HINT=/usr/bin")).toBe(
    "export OPENAI_KEY=[redacted]\nPATH_HINT=[redacted]",
  );
  const env = JSON.parse(redactField(JSON.stringify({ env: { HOME: "/Users/a" } }))) as object;
  expect(env).toEqual({ env: "[redacted]" });
});

it("omits tool output by default and keeps it when asked", () => {
  const events = [event({ payload: '{"cmd":"cat /Users/example/.env"}', result: "SECRET=1" })];
  const without = toExportRecords(events, { redact: true, includeToolOutput: false });
  expect(without[0]).not.toHaveProperty("result");
  expect(without[0]!.payload).toBe('{"cmd":"cat ~/.env"}');
  const withOutput = toExportRecords(events, { redact: true, includeToolOutput: true });
  expect(withOutput[0]!.result).toBe("SECRET=[redacted]");
});

it("leaves text alone when redaction is off", () => {
  const out = serializeExport([event({ text: "/Users/example/x" })], {
    format: "jsonl",
    redact: false,
    includeToolOutput: false,
  });
  expect(out).toContain("/Users/example/x");
});

it("writes JSON, JSONL and Markdown with one turn heading per turn", () => {
  const events = [
    event({ role: "USER", name: "", type: "user_message", text: "hi", turn: 1 }),
    event({ id: "e2" as ExportEvent["id"], payload: '{"a":1}', result: "```x```", turn: 2 }),
  ];
  const options = { redact: true, includeToolOutput: true };
  const json = JSON.parse(serializeExport(events, { ...options, format: "json" })) as {
    format: string;
    version: number;
    events: unknown[];
  };
  expect([json.format, json.version, json.events.length]).toEqual(["r3code-trajectory", 1, 2]);
  const lines = serializeExport(events, { ...options, format: "jsonl" })
    .trim()
    .split("\n");
  expect(lines.map((line) => (JSON.parse(line) as { turn: number }).turn)).toEqual([1, 2]);
  const md = serializeExport(events, { ...options, format: "markdown" });
  expect(md.match(/## Turn/g)).toHaveLength(2);
  expect(md).toContain("````text");
});

it("can mask paths, environment and credentials independently", () => {
  const source = JSON.stringify({
    path: "/Users/alice/file",
    env: { MODE: "test" },
    password: "hidden",
  });
  const options = { redact: true, hideHome: false, hideEnv: true };
  expect(JSON.parse(redactField(source, options))).toEqual({
    path: "/Users/alice/file",
    env: "[redacted]",
    password: "[redacted]",
  });
  expect(
    redactField("-----BEGIN PRIVATE KEY-----\nsample\n-----END PRIVATE KEY-----"),
  ).not.toContain("sample");
});
