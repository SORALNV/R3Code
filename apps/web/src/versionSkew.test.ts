import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const branding = vi.hoisted(() => ({ APP_VERSION: "0.0.34" }));
const runtime = vi.hoisted(() => ({ r3: null as null | object }));
vi.mock("./branding", () => branding);
vi.mock("./components/r3code/runtime", () => ({
  get r3() {
    return runtime.r3;
  },
}));
import {
  isServerSelfUpdateBlocked,
  manualServerUpdateCommand,
  resolveServerConfigVersionMismatch,
  resolveServerSelfUpdateCapability,
  resolveVersionMismatch,
} from "./versionSkew";

const MISMATCH_HINT =
  "Version mismatch. Try syncing the client and server to the same T3 Code version.";

describe("versionSkew", () => {
  it("updates only the proven install and safely quotes its paths", () => {
    expect(manualServerUpdateCommand("0.0.45", { kind: "npm-global", prefix: "/opt/node" })).toBe(
      "npm install --global --prefix '/opt/node' t3@0.0.45",
    );
    expect(
      manualServerUpdateCommand("0.0.45", { kind: "npm-global", prefix: "/opt/maria's node" }),
    ).toBe("npm install --global --prefix '/opt/maria'\\''s node' t3@0.0.45");
    expect(
      manualServerUpdateCommand("0.0.45", {
        kind: "t3-launcher",
        launcher: "t3",
        baseDir: "/home/u/.t3",
      }),
    ).toBe("'t3' update --base-dir '/home/u/.t3' 0.0.45");
    expect(
      manualServerUpdateCommand("0.0.45", {
        kind: "t3-launcher",
        launcher: "/opt/maria's bin/t3",
        baseDir: "/data/t3 home",
      }),
    ).toBe("'/opt/maria'\\''s bin/t3' update --base-dir '/data/t3 home' 0.0.45");
  });
  beforeEach(() => {
    branding.APP_VERSION = "0.0.34";
    runtime.r3 = null;
  });

  it("returns a mismatch when the server is behind the client", () => {
    expect(resolveVersionMismatch("0.0.33")).toEqual({
      clientVersion: "0.0.34",
      serverVersion: "0.0.33",
      hint: MISMATCH_HINT,
    });
  });

  it("does not warn when the server is ahead of the client", () => {
    expect(resolveVersionMismatch("0.0.35")).toBeNull();
    expect(resolveVersionMismatch("9.9.9")).toBeNull();
  });

  it.each(["0.0.34-nightly.20260823.1124"])(
    "warns when nightly server %s is behind a nightly client on the same release",
    (serverVersion) => {
      branding.APP_VERSION = "0.0.34-nightly.20260824.1125";

      expect(resolveVersionMismatch(serverVersion)).toEqual({
        clientVersion: "0.0.34-nightly.20260824.1125",
        serverVersion,
        hint: MISMATCH_HINT,
      });
    },
  );

  it("also protects the server when the fork runs as a custom frontend", () => {
    expect(isServerSelfUpdateBlocked()).toBe(true);
    const config = {
      environment: {
        environmentId: "env-test",
        label: "Test server",
        platform: { os: "linux", arch: "x64" },
        serverVersion: "0.0.33",
        capabilities: { repositoryIdentity: true, serverSelfUpdate: "boot-service" },
      },
      settings: { continueThreadsAfterServerUpdate: false },
    } as never;
    expect(resolveServerSelfUpdateCapability(config)).toBeNull();
    expect(resolveServerConfigVersionMismatch(config)).not.toBeNull();
  });

  it("blocks server self-update and manual commands in R3Code", () => {
    runtime.r3 = {};
    expect(isServerSelfUpdateBlocked()).toBe(true);
    expect(
      manualServerUpdateCommand("0.0.45", { kind: "npm-global", prefix: "/opt/node" }),
    ).toBeNull();
    for (const capability of ["boot-service", "desktop-managed"] as const) {
      expect(
        resolveServerSelfUpdateCapability({
          environment: {
            environmentId: "env-test",
            label: "Test server",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.1.18",
            capabilities: { repositoryIdentity: true, serverSelfUpdate: capability },
          },
          settings: { continueThreadsAfterServerUpdate: false },
        } as never),
      ).toBeNull();
    }
    expect(
      resolveServerConfigVersionMismatch({
        environment: {
          environmentId: "env-test",
          label: "Test server",
          platform: { os: "linux", arch: "x64" },
          serverVersion: "0.0.33",
          capabilities: { repositoryIdentity: true },
        },
        settings: { continueThreadsAfterServerUpdate: false },
      } as never),
    ).toBeNull();
  });
});
