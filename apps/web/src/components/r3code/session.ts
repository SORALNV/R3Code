import type { NativeClient } from "./runtime";

export async function requestSession(
  { connect }: NativeClient,
  action: "restore" | "login" | "logout",
) {
  const account = await connect(action);
  if (action === "login" && !account) return { status: "cancelled" } as const;
  if (!account || action === "logout") return { status: "signed-out" } as const;
  // Never renew for a different user after a session change.
  return {
    status: "active",
    account,
    readToken: () => connect(`token:${account}`),
  } as const;
}

const retryDelays = [2_000, 5_000, 15_000, 30_000] as const;

export function nextSessionRestoreRetryDelayMs(attempt: number): number | null {
  return retryDelays[attempt] ?? null;
}

export function isTransientSessionError(error: unknown): boolean {
  const code = error instanceof Error ? error.message : error;
  return code !== "denied" && code !== "unsupported";
}
