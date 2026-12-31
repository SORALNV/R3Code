import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts/ipc";
import { r3, type NativeClient, type NativeUpdate } from "./runtime";

export type R3CodeUpdateBridge = Pick<
  DesktopBridge,
  "getUpdateState" | "onUpdateState" | "checkForUpdate" | "downloadUpdate" | "installUpdate"
> &
  Pick<DesktopBridge, "openExternal">;

/** Turns the small native update API into the shape the sidebar update control expects. */
export function createR3CodeUpdateBridge(
  native: NativeUpdate,
  openExternal?: NativeClient["openExternal"],
): R3CodeUpdateBridge {
  let lastSerialized = "";
  let timer: number | undefined;
  let activeActions = 0;
  const listeners = new Set<(state: DesktopUpdateState) => void>();

  const publish = (state: DesktopUpdateState) => {
    const serialized = JSON.stringify(state);
    if (serialized === lastSerialized) return;
    lastSerialized = serialized;
    for (const listener of listeners) listener(state);
  };

  const readState = async () => {
    const state = await native.state();
    publish(state);
    return state;
  };

  const schedule = () => {
    if (typeof window === "undefined" || listeners.size === 0) return;
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(
      () => {
        timer = undefined;
        void readState()
          .catch(() => {})
          .finally(schedule);
      },
      activeActions > 0 ? 150 : 1000,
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

  return {
    getUpdateState: readState,
    onUpdateState: (listener) => {
      listeners.add(listener);
      if (listeners.size === 1) {
        void readState()
          .catch(() => {})
          .finally(schedule);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && timer !== undefined) {
          window.clearTimeout(timer);
          timer = undefined;
        }
      };
    },
    checkForUpdate: () => runAction(() => native.check()),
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
