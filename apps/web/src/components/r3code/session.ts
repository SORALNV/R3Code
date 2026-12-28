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
