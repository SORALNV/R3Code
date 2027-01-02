import { ORCHESTRATION_PROTOCOL_VERSION } from "@t3tools/contracts/environment";
import type { ExecutionEnvironmentDescriptor } from "@t3tools/contracts/environment";
import { expect, it } from "vite-plus/test";

import { connectionBadgeDetails, parseLastSyncAt } from "./connectionBadgeDetails";

function descriptor(orchestrationProtocolVersion: number): ExecutionEnvironmentDescriptor {
  return {
    environmentId: "environment-1",
    label: "Mac Studio",
    platform: { os: "macos", machine: "server" },
    serverVersion: "0.1.16",
    orchestrationProtocolVersion,
    capabilities: {},
  } as unknown as ExecutionEnvironmentDescriptor;
}

it("derives version and protocol compatibility only from the host descriptor", () => {
  expect(
    connectionBadgeDetails({ descriptor: descriptor(ORCHESTRATION_PROTOCOL_VERSION) }),
  ).toEqual({
    serverVersion: "0.1.16",
    compatibility: "compatible",
    latencyMs: null,
    lastSyncAt: null,
  });
  expect(
    connectionBadgeDetails({ descriptor: descriptor(ORCHESTRATION_PROTOCOL_VERSION + 1) }),
  ).toMatchObject({ serverVersion: "0.1.16", compatibility: "incompatible" });
  expect(connectionBadgeDetails({ phase: "unsupported" })).toMatchObject({
    serverVersion: null,
    compatibility: "incompatible",
  });
  expect(connectionBadgeDetails({ phase: "connected" }).compatibility).toBe("unknown");
});

it("keeps missing or invalid latency and sync evidence absent", () => {
  expect(
    connectionBadgeDetails({ latencyMs: 42.4, lastSyncAt: "2026-01-02T03:04:05.000Z" }),
  ).toMatchObject({
    latencyMs: 42.4,
    lastSyncAt: Date.parse("2026-01-02T03:04:05.000Z"),
  });
  expect(connectionBadgeDetails({ latencyMs: -1, lastSyncAt: "not a date" })).toMatchObject({
    latencyMs: null,
    lastSyncAt: null,
  });
  expect(connectionBadgeDetails({ latencyMs: Number.NaN, lastSyncAt: 0 })).toMatchObject({
    latencyMs: null,
    lastSyncAt: null,
  });
  expect(parseLastSyncAt("")).toBeNull();
  expect(parseLastSyncAt(123)).toBe(123);
});
