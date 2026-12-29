import type { DesktopBridge } from "@t3tools/contracts/ipc";

type ConnectAction = "login" | "logout" | "restore" | `token:${string}`;
export interface NativeClient {
  readonly appleSpeech?: NonNullable<DesktopBridge["appleSpeech"]>;
  readonly proof?: (operation: "existing" | "create" | `sign:${string}`) => Promise<string>;
  readonly relayUrl: string;
  readonly connect: (action: ConnectAction) => Promise<string>;
}

export const r3 =
  typeof window !== "undefined" &&
  window.location?.protocol === "tauri:" &&
  window.location.hostname === "localhost" &&
  !window.desktopBridge
    ? ((window as Window & { readonly r3code?: NativeClient }).r3code ?? null)
    : null;

export function openAccount() {
  window.dispatchEvent(new Event("r3-account"));
}
