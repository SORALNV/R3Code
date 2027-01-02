import type {
  DesktopBridge,
  DesktopUpdateActionResult,
  DesktopUpdateCheckResult,
  DesktopUpdateState,
} from "@t3tools/contracts/ipc";

type ConnectAction = "login" | "logout" | "restore" | `token:${string}`;
export interface NativeUpdate {
  readonly state: () => Promise<DesktopUpdateState>;
  readonly check: () => Promise<DesktopUpdateCheckResult>;
  readonly download: () => Promise<DesktopUpdateActionResult>;
  readonly install: (expectedVersion?: string) => Promise<DesktopUpdateActionResult>;
}
export interface NativeClient {
  readonly appleSpeech?: NonNullable<DesktopBridge["appleSpeech"]>;
  readonly menu?: (name: "account" | "environments") => void;
  readonly proof?: (operation: "existing" | "create" | `sign:${string}`) => Promise<string>;
  readonly version?: string;
  readonly relayUrl: string;
  readonly connect: (action: ConnectAction) => Promise<string>;
  readonly notification?: (action: string, value: string) => Promise<void>;
  readonly openEditor?: (url: string) => Promise<void>;
  readonly openSettings?: () => Promise<void>;
  readonly openExternal?: (url: string) => Promise<void>;
  readonly update?: NativeUpdate;
}

export const r3 =
  typeof window !== "undefined" &&
  window.location?.protocol === "tauri:" &&
  window.location.hostname === "localhost" &&
  !window.desktopBridge
    ? ((window as Window & { readonly r3code?: NativeClient }).r3code ?? null)
    : null;

export function openAccount() {
  if (r3?.menu) r3.menu("account");
  else window.dispatchEvent(new Event("r3-account"));
}
