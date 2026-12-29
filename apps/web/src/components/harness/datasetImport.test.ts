import { expect, it } from "vite-plus/test";
import {
  DATASET_LIMITS,
  DatasetImportError,
  parseDataset,
  summarizeDataset,
  summarizeSession,
} from "./datasetImport";
import { serializeExport, type ExportEvent } from "./harnessExport";

const size = (text: string) => new TextEncoder().encode(text).length;
const load = (name: string, text: string) => parseDataset(name, text, size(text));
const messageError = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DatasetImportError);
    return (error as Error).message;
  }
  throw new Error("expected an import error");
};

it("round-trips an R3Code JSON and JSONL export", () => {
  const events = [
    {
      id: "u",
      runId: "r",
      type: "user_message",
      streaming: false,
      status: "completed",
      startedAt: null,
      completedAt: null,
      updatedAt: "",
      durationMs: null,
      text: "fix it",
      name: "",
      payload: "",
      result: "",
      turn: 1,
      role: "USER",
    },
    {
      id: "t",
      runId: "r",
      type: "command_execution",
      streaming: false,
      status: "failed",
      startedAt: null,
      completedAt: null,
      updatedAt: "",
      durationMs: null,
      text: "",
      name: "command",
      payload: '{"input":"ls"}',
      result: "boom",
      exitCode: 1,
      turn: 1,
      role: "TOOL",
    },
  ] as unknown as ExportEvent[];
  const options = { redact: true, includeToolOutput: true } as const;
  const fromJson = load("x.json", serializeExport(events, { ...options, format: "json" }));
  expect(fromJson.sessions[0]).toMatchObject({ format: "r3code", truncated: false });
  expect(fromJson.sessions[0]!.messages.map((m) => m.role)).toEqual(["user", "tool"]);
  const fromJsonl = load("x.jsonl", serializeExport(events, { ...options, format: "jsonl" }));
  expect(fromJsonl.sessions).toHaveLength(1);
  expect(summarizeDataset(fromJsonl.sessions).topTools).toEqual([{ name: "command", count: 1 }]);
});

it("reads chat, ShareGPT and SWE-style trajectories", () => {
  const chat = load(
    "chat.json",
    JSON.stringify({
      messages: [
        { role: "system", content: "be brief" },
        { role: "user", content: [{ type: "text", text: "hello" }] },
        {
          role: "assistant",
          content: "",
          tool_calls: [{ function: { name: "read_file" } }],
        },
        { role: "tool", name: "read_file", content: "file body" },
      ],
    }),
  );
  const chatSummary = summarizeDataset(chat.sessions);
  expect(chatSummary.byRole).toEqual({ system: 1, user: 1, assistant: 1, tool: 1 });
  expect(chatSummary.toolCalls).toBe(1);

  const sharegpt = load(
    "share.jsonl",
    [
      JSON.stringify({
        conversations: [
          { from: "human", value: "hi" },
          { from: "gpt", value: "yo" },
        ],
      }),
      JSON.stringify([{ from: "human", value: "one" }]),
    ].join("\n"),
  );
  expect(sharegpt.sessions.map((s) => s.format)).toEqual(["sharegpt", "sharegpt"]);

  const swe = load(
    "swe.json",
    JSON.stringify({
      instance_id: "repo-1",
      trajectory: [{ thought: "look", action: "ls -la", observation: "a b" }],
    }),
  );
  expect(swe.sessions[0]).toMatchObject({ id: "repo-1", format: "trajectory" });
  expect(summarizeSession(swe.sessions[0]!).toolCalls).toBe(1);
});

it("gives safe, bounded errors and never echoes content", () => {
  expect(messageError(() => load("a.txt", "{}"))).toMatch(/Choose a \.json/);
  expect(messageError(() => load("a.json", "{ secret: nope"))).toBe("This file is not valid JSON.");
  expect(messageError(() => load("a.jsonl", '{"a":1}\n{"oops'))).toBe("Line 2 is not valid JSON.");
  expect(messageError(() => parseDataset("a.json", "{}", DATASET_LIMITS.fileBytes + 1))).toMatch(
    /larger than 5 MB/,
  );
  expect(messageError(() => load("a.json", '{"other":1}'))).toMatch(/No chat/);
  const lines = Array.from({ length: DATASET_LIMITS.lines + 1 }, () => "{}").join("\n");
  expect(messageError(() => load("a.jsonl", lines))).toMatch(/more than/);
});

it("caps messages per session and marks the session truncated", () => {
  const messages = Array.from({ length: DATASET_LIMITS.messagesPerSession + 5 }, () => ({
    role: "user",
    content: "x",
  }));
  const [session] = load("big.json", JSON.stringify({ messages })).sessions;
  expect(session).toMatchObject({ truncated: true });
  expect(session!.messages).toHaveLength(DATASET_LIMITS.messagesPerSession);
});
