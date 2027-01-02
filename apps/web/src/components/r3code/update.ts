import type {
  DesktopBridge,
  DesktopUpdateCheckResult,
  DesktopUpdateState,
} from "@t3tools/contracts/ipc";
import { r3, type NativeClient, type NativeUpdate } from "./runtime";

export type R3CodeUpdateBridge = Pick<
  DesktopBridge,
  "getUpdateState" | "onUpdateState" | "checkForUpdate" | "downloadUpdate" | "installUpdate"
> &
  Pick<DesktopBridge, "openExternal">;

export interface R3CodeUpdateBridgeOptions {
  readonly checkOnLaunch?: boolean;
}

const R3CODE_CHECK_UPDATE_EVENT = "r3-check-update";
const ACTIVE_POLL_INTERVAL_MS = 150;
const EXTERNAL_POLL_INTERVAL_MS = 1000;

/** Turns the small native update API into the shape the sidebar update control expects. */
export function createR3CodeUpdateBridge(
  native: NativeUpdate,
  openExternal?: NativeClient["openExternal"],
  options: R3CodeUpdateBridgeOptions = {},
): R3CodeUpdateBridge {
  let lastSerialized = "";
  let lastState: DesktopUpdateState | null = null;
  let timer: number | undefined;
  let activeActions = 0;
  let checkInFlight: Promise<DesktopUpdateCheckResult> | null = null;
  const listeners = new Set<(state: DesktopUpdateState) => void>();

  const publish = (state: DesktopUpdateState) => {
    const serialized = JSON.stringify(state);
    if (serialized === lastSerialized) return;
    lastSerialized = serialized;
    for (const listener of listeners) listener(state);
  };

  const readState = async () => {
    const state = await native.state();
    lastState = state;
    publish(state);
    return state;
  };

  const isActive = () =>
    activeActions > 0 || lastState?.status === "checking" || lastState?.status === "downloading";

  const schedule = () => {
    if (typeof window === "undefined" || listeners.size === 0) return;
    if (!isActive()) {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      return;
    }
    if (timer !== undefined) return;
    timer = window.setTimeout(
      () => {
        timer = undefined;
        void readState()
          .catch(() => {})
          .finally(schedule);
      },
      activeActions > 0 ? ACTIVE_POLL_INTERVAL_MS : EXTERNAL_POLL_INTERVAL_MS,
    );
  };

  const runAction = async <T>(action: () => Promise<T>): Promise<T> => {
    activeActions += 1;
    schedule();
    try {
      return await action();
    } finally {
      activeActions -= 1;
      await readState().catch(() => {});
      schedule();
    }
  };

  const checkForUpdate = () => {
    if (checkInFlight !== null) return checkInFlight;
    const next = runAction(() => native.check()).finally(() => {
      if (checkInFlight === next) checkInFlight = null;
    });
    checkInFlight = next;
    return next;
  };

  const onCheckUpdateEvent = () => {
    void checkForUpdate().catch(() => {});
  };
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener(R3CODE_CHECK_UPDATE_EVENT, onCheckUpdateEvent);
  }

  if (options.checkOnLaunch ?? true) {
    void readState()
      .catch(() => null)
      .then((state) => {
        if (state?.status === "idle") void checkForUpdate().catch(() => {});
      });
  }

  return {
    getUpdateState: readState,
    onUpdateState: (listener) => {
      listeners.add(listener);
      if (listeners.size === 1) {
        // A launch read may have published before anyone listened; replay the current state.
        lastSerialized = "";
        void readState()
          .catch(() => {})
          .finally(schedule);
      } else if (lastState !== null) {
        listener(lastState);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && timer !== undefined) {
          window.clearTimeout(timer);
          timer = undefined;
        }
      };
    },
    checkForUpdate,
    downloadUpdate: () => runAction(() => native.download()),
    installUpdate: (expectedVersion) => runAction(() => native.install(expectedVersion)),
    openExternal: async (url) => {
      if (!openExternal) return false;
      try {
        await openExternal(url);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export const r3codeUpdateBridge =
  r3?.update === undefined ? undefined : createR3CodeUpdateBridge(r3.update, r3.openExternal);
