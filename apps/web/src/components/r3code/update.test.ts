import type { DesktopUpdateState } from "@t3tools/contracts/ipc";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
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

function installFakeWindow() {
  const target = new EventTarget();
  vi.stubGlobal("window", {
    setTimeout: (run: () => void, ms?: number) => globalThis.setTimeout(run, ms),
    clearTimeout: (id: number) => globalThis.clearTimeout(id),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
  });
  return target;
}

async function flushMicrotasks() {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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
  const bridge = createR3CodeUpdateBridge(native, openExternal, { checkOnLaunch: false });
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
    { checkOnLaunch: false },
  );
  await expect(bridge.openExternal("https://example.test")).resolves.toBe(false);
});

it("passively checks once on launch when the updater starts idle", async () => {
  let state = baseState;
  const native = {
    state: vi.fn(async () => state),
    check: vi.fn(async () => {
      state = { ...state, status: "up-to-date", checkedAt: "2027-01-01T00:00:00.000Z" };
      return { checked: true, state };
    }),
    download: vi.fn(async () => ({ accepted: false, completed: false, state })),
    install: vi.fn(async () => ({ accepted: false, completed: false, state })),
  };
  const bridge = createR3CodeUpdateBridge(native);
  const unsubscribe = bridge.onUpdateState(() => {});

  await flushMicrotasks();
  expect(native.check).toHaveBeenCalledOnce();
  expect(state.status).toBe("up-to-date");
  unsubscribe();
});

it("does not passively check a launch that already has an update state", async () => {
  const state: DesktopUpdateState = {
    ...baseState,
    status: "downloaded",
    availableVersion: "0.2.8",
    downloadedVersion: "0.2.8",
  };
  const native = {
    state: vi.fn(async () => state),
    check: vi.fn(async () => ({ checked: true, state })),
    download: vi.fn(async () => ({ accepted: true, completed: true, state })),
    install: vi.fn(async () => ({ accepted: true, completed: true, state })),
  };
  const bridge = createR3CodeUpdateBridge(native);
  const unsubscribe = bridge.onUpdateState(() => {});

  await flushMicrotasks();
  expect(native.check).not.toHaveBeenCalled();
  unsubscribe();
});

it("does not poll native state while the updater is idle", async () => {
  vi.useFakeTimers();
  installFakeWindow();
  const state: DesktopUpdateState = { ...baseState, status: "up-to-date" };
  const native = {
    state: vi.fn(async () => state),
    check: vi.fn(async () => ({ checked: true, state })),
    download: vi.fn(async () => ({ accepted: false, completed: false, state })),
    install: vi.fn(async () => ({ accepted: false, completed: false, state })),
  };
  const bridge = createR3CodeUpdateBridge(native, undefined, { checkOnLaunch: false });
  const unsubscribe = bridge.onUpdateState(() => {});

  await flushMicrotasks();
  expect(native.state).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(native.state).toHaveBeenCalledOnce();
  unsubscribe();
});

it("polls state while an action is active and stops when it finishes", async () => {
  vi.useFakeTimers();
  installFakeWindow();
  let state: DesktopUpdateState = {
    ...baseState,
    status: "available",
    availableVersion: "0.2.8",
  };
  const download = Promise.withResolvers<{
    accepted: boolean;
    completed: boolean;
    state: DesktopUpdateState;
  }>();
  const native = {
    state: vi.fn(async () => state),
    check: vi.fn(async () => ({ checked: true, state })),
    download: vi.fn(() => download.promise),
    install: vi.fn(async () => ({ accepted: false, completed: false, state })),
  };
  const bridge = createR3CodeUpdateBridge(native, undefined, { checkOnLaunch: false });
  const unsubscribe = bridge.onUpdateState(() => {});
  await flushMicrotasks();
  const initialReads = native.state.mock.calls.length;

  const pendingDownload = bridge.downloadUpdate();
  state = { ...state, status: "downloading", downloadPercent: 40 };
  await vi.advanceTimersByTimeAsync(160);
  expect(native.state.mock.calls.length).toBeGreaterThan(initialReads);

  state = {
    ...state,
    status: "downloaded",
    downloadedVersion: "0.2.8",
    downloadPercent: 100,
  };
  download.resolve({ accepted: true, completed: true, state });
  await pendingDownload;
  const finalReads = native.state.mock.calls.length;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(native.state.mock.calls.length).toBe(finalReads);
  unsubscribe();
});

describe("menu check event", () => {
  it("checks for updates when the menu dispatches r3-check-update", async () => {
    const target = installFakeWindow();
    const state: DesktopUpdateState = { ...baseState, status: "up-to-date" };
    const native = {
      state: vi.fn(async () => state),
      check: vi.fn(async () => ({ checked: true, state })),
      download: vi.fn(async () => ({ accepted: false, completed: false, state })),
      install: vi.fn(async () => ({ accepted: false, completed: false, state })),
    };
    createR3CodeUpdateBridge(native, undefined, { checkOnLaunch: false });

    target.dispatchEvent(new Event("r3-check-update"));
    await flushMicrotasks();
    expect(native.check).toHaveBeenCalledOnce();
  });
});
