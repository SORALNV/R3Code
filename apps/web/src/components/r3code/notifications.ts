import { r3 } from "./runtime";

export const NATIVE_NOTIFICATION_EVENT = "r3-notification-event";

type NativeNotificationMethod = (action: string, value: string) => Promise<void>;
type NativeNotificationHost = { readonly notification?: NativeNotificationMethod };

export interface NativeThreadNotification {
  addEventListener(type: "click" | "close", listener: () => void): void;
  close(): void;
}

interface NativeNotificationEntry {
  readonly id: string;
  readonly bridge: NativeNotificationMethod;
  readonly listeners: {
    readonly click: Set<() => void>;
    readonly close: Set<() => void>;
  };
  active: boolean;
}

interface NativeNotificationEventDetail {
  readonly id?: unknown;
  readonly action?: unknown;
}

export function nativeNotificationBridge(): NativeNotificationMethod | null {
  const host = r3 as NativeNotificationHost | null;
  if (host === null || typeof host.notification !== "function") return null;
  const notification = host.notification;
  return (action, value) => notification.call(host, action, value);
}

export function createNativeNotificationService(
  bridge: NativeNotificationMethod | null,
  target: Pick<Window, "addEventListener"> | null = typeof window === "undefined" ? null : window,
) {
  const entries = new Map<string, NativeNotificationEntry>();
  let listening = false;

  const emit = (entry: NativeNotificationEntry, type: "click" | "close") => {
    if (type === "close") entry.active = false;
    for (const listener of entry.listeners[type]) listener();
  };

  const ensureListener = () => {
    if (listening || target === null) return;
    listening = true;
    target.addEventListener(NATIVE_NOTIFICATION_EVENT, (event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail !== "object" || detail === null) return;
      const { id, action } = detail as NativeNotificationEventDetail;
      if (typeof id !== "string" || (action !== "click" && action !== "dismiss")) return;
      const entry = entries.get(id);
      if (entry === undefined) return;
      entries.delete(id);
      emit(entry, action === "dismiss" ? "close" : "click");
    });
  };

  return {
    async prepare(): Promise<void> {
      if (!bridge) return;
      try {
        await bridge("prepare", "");
      } catch {
        // The shell is unavailable; notifications stay off without interrupting the app.
      }
    },

    async requestPermission(): Promise<boolean> {
      if (!bridge) return false;
      try {
        await bridge("request", "");
        return true;
      } catch {
        return false;
      }
    },

    async clear(): Promise<void> {
      if (!bridge) return;
      try {
        await bridge("clear", "*");
      } catch {
        // Clearing is best effort.
      }
    },

    setBadge(count: number): boolean {
      if (!bridge) return false;
      const normalized = Number.isFinite(count)
        ? Math.max(0, Math.min(2_147_483_647, Math.trunc(count)))
        : 0;
      void bridge("badge", String(normalized)).catch(() => undefined);
      return true;
    },

    show(input: { readonly id: string; readonly title: string }): NativeThreadNotification | null {
      if (!bridge) return null;
      ensureListener();
      const entry: NativeNotificationEntry = {
        id: input.id,
        bridge,
        listeners: { click: new Set(), close: new Set() },
        active: true,
      };
      entries.set(input.id, entry);
      const handle: NativeThreadNotification = {
        addEventListener: (type, listener) => {
          entry.listeners[type].add(listener);
        },
        close: () => {
          if (!entry.active) return;
          entry.active = false;
          entries.delete(input.id);
          void Promise.resolve()
            .then(() => entry.bridge("clear", input.id))
            .catch(() => undefined);
        },
      };
      const payload = JSON.stringify({ id: input.id, title: input.title });
      void Promise.resolve()
        .then(() => bridge("show", payload))
        .catch(() => {
          if (!entry.active) return;
          entry.active = false;
          entries.delete(input.id);
          emit(entry, "close");
        });
      return handle;
    },
  };
}

let defaultService: ReturnType<typeof createNativeNotificationService> | null = null;
function nativeNotificationService() {
  defaultService ??= createNativeNotificationService(nativeNotificationBridge());
  return defaultService;
}

export function prepareNativeNotifications(): Promise<void> {
  return nativeNotificationService().prepare();
}

export function requestNativeNotificationPermission(): Promise<boolean> {
  return nativeNotificationService().requestPermission();
}

export function clearNativeNotifications(): Promise<void> {
  return nativeNotificationService().clear();
}

export function setNativeNotificationBadge(count: number): boolean {
  return nativeNotificationService().setBadge(count);
}

export function showNativeThreadNotification(input: {
  readonly id: string;
  readonly title: string;
}): NativeThreadNotification | null {
  return nativeNotificationService().show(input);
}
