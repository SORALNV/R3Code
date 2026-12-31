import type { DesktopUpdateState } from "@t3tools/contracts/ipc";
import { expect, it, vi } from "vite-plus/test";
import { createR3CodeUpdateBridge } from "./update";

const baseState: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "latest",
  currentVersion: "0.2.7",
  hostArch: "arm64",
  appArch: "arm64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

it("drives the check, download and install flow through the native updater", async () => {
  let state = baseState;
  const native = {
    state: vi.fn(async () => state),
    check: vi.fn(async () => {
      state = { ...state, status: "available", availableVersion: "0.2.8" };
      return { checked: true, state };
    }),
    download: vi.fn(async () => {
      state = {
        ...state,
        status: "downloaded",
        downloadedVersion: "0.2.8",
        downloadPercent: 100,
      };
      return { accepted: true, completed: true, state };
    }),
    install: vi.fn(async (expectedVersion?: string) => {
      expect(expectedVersion).toBe("0.2.8");
      return { accepted: true, completed: true, state };
    }),
  };
  const openExternal = vi.fn(async () => {});
  const bridge = createR3CodeUpdateBridge(native, openExternal);
  const seen: string[] = [];
  const unsubscribe = bridge.onUpdateState((next) => seen.push(next.status));

  await expect(bridge.getUpdateState()).resolves.toMatchObject({ status: "idle" });
  const checked = await bridge.checkForUpdate();
  expect(checked.checked).toBe(true);
  expect(checked.state.availableVersion).toBe("0.2.8");
  const downloaded = await bridge.downloadUpdate();
  expect(downloaded.completed).toBe(true);
  expect(downloaded.state.downloadedVersion).toBe("0.2.8");
  const installed = await bridge.installUpdate("0.2.8");
  expect(installed.completed).toBe(true);
  expect(seen).toContain("available");
  expect(seen).toContain("downloaded");
  expect(await bridge.openExternal("https://github.com/SORALNV/R3Code/releases")).toBe(true);
  expect(openExternal).toHaveBeenCalledOnce();
  unsubscribe();
});

it("reports an unopenable release link without throwing", async () => {
  const bridge = createR3CodeUpdateBridge(
    {
      state: async () => baseState,
      check: async () => ({ checked: true, state: baseState }),
      download: async () => ({ accepted: false, completed: false, state: baseState }),
      install: async () => ({ accepted: false, completed: false, state: baseState }),
    },
    async () => {
      throw new Error("blocked");
    },
  );
  await expect(bridge.openExternal("https://example.test")).resolves.toBe(false);
});
