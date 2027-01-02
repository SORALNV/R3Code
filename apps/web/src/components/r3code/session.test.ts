import * as Effect from "effect/Effect";
import { deviceProof } from "./deviceProof";
import { expect, it } from "@effect/vitest";
import { isTransientSessionError, nextSessionRestoreRetryDelayMs, requestSession } from "./session";

const relayUrl = "https://relay.example.test";

it("binds lazy token renewals to the restored account", async () => {
  const requests: string[] = [];
  const session = await requestSession(
    {
      relayUrl,
      async connect(request) {
        requests.push(request);
        return request === "restore" ? "user_A" : String(requests.length);
      },
    },
    "restore",
  );
  expect(requests).toEqual(["restore"]);
  if (session.status !== "active") throw new Error("expected an active account");
  expect(session.account).toBe("user_A");
  expect(await session.readToken()).toBe("2");
  expect(await session.readToken()).toBe("3");
  expect(requests).toEqual(["restore", "token:user_A", "token:user_A"]);
});

it("distinguishes a cancelled native prompt from a signed-out session", async () => {
  const client = { relayUrl, connect: async () => "" };
  expect((await requestSession(client, "login")).status).toBe("cancelled");
  expect((await requestSession(client, "logout")).status).toBe("signed-out");
  expect((await requestSession(client, "restore")).status).toBe("signed-out");
});

it("never signals route removal after a transient restore failure", async () => {
  const offline = async () => {
    throw new Error("offline");
  };
  await expect(requestSession({ relayUrl, connect: offline }, "restore")).rejects.toThrow(
    "offline",
  );
});

it.effect("keeps a missing device key distinct from an inaccessible one", () =>
  Effect.gen(function* () {
    expect(yield* deviceProof(async () => "", "existing")).toBeNull();
    const broken = deviceProof(async () => "AA==", "existing");
    expect((yield* Effect.exit(broken))._tag).toBe("Failure");
  }),
);

it.effect("uses the native public point and sends only the proof input for signing", () =>
  Effect.gen(function* () {
    const calls: string[] = [];
    const key = yield* deviceProof(async (request) => {
      calls.push(request);
      return btoa("\x00".repeat(32) + "\xff".repeat(32));
    }, "create");
    if (!key) throw new Error("expected a device key");
    expect(key.publicJwk.x).toBe("A".repeat(43));
    expect(key.publicJwk.y).toBe("_".repeat(42) + "8");
    const input = new TextEncoder().encode("header.body");
    expect(yield* key.sign(input)).toHaveLength(64);
    expect(calls).toEqual(["create", "sign:header.body"]);
  }),
);

it("bounds automatic restore retries and keeps permanent native failures manual", () => {
  expect([0, 1, 2, 3, 4, -1].map(nextSessionRestoreRetryDelayMs)).toEqual([
    2_000,
    5_000,
    15_000,
    30_000,
    null,
    null,
  ]);
  expect(isTransientSessionError(new Error("unavailable"))).toBe(true);
  expect(isTransientSessionError(new Error("incomplete"))).toBe(true);
  expect(isTransientSessionError(new Error("offline"))).toBe(true);
  expect(isTransientSessionError(new Error("denied"))).toBe(false);
  expect(isTransientSessionError(new Error("unsupported"))).toBe(false);
});
