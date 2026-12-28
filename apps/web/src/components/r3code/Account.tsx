import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { T } from "gt-react";
import { useEffect, useState } from "react";
import {
  activateManagedRelayAuthentication,
  cleanUpManagedRelayAccount,
  deactivateManagedRelayAuthentication,
} from "~/cloud/managedAuth";
import { requestSession } from "./session";
import { r3 } from "./runtime";
import { useEnvironments } from "~/state/environments";
import { CloudEnvironmentConnectRows } from "../cloud/CloudEnvironmentConnectList";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogPanel,
} from "../ui/dialog";

async function changeAccount(action: "restore" | "login" | "logout") {
  if (!r3) return;
  const next = await requestSession(r3, action);
  if (next.status === "cancelled") return;
  if (next.status === "signed-out") {
    deactivateManagedRelayAuthentication();
    await cleanUpManagedRelayAccount();
    return;
  }
  activateManagedRelayAuthentication(next.account, next.readToken);
}

// Share one restore across StrictMode mounts. No credentials live in web storage.
let restore: Promise<void> | undefined;

export default function Account() {
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const session = useAtomValue(managedRelaySessionAtom);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to the macOS menu and attach the Keychain session once.
  useEffect(() => {
    let current = true;
    const account = () => setOpen(true);
    const settings = () => {
      setOpen(false);
      void navigate({ to: "/settings/connections" });
    };
    window.addEventListener("r3-account", account);
    window.addEventListener("r3-environments", settings);
    void settlePromise(() => (restore ??= changeAccount("restore"))).then((result) => {
      if (current) {
        setPending(false);
        setFailed(result._tag !== "Success");
      }
    });
    return () => {
      current = false;
      window.removeEventListener("r3-account", account);
      window.removeEventListener("r3-environments", settings);
    };
  }, [navigate]);

  async function update() {
    setPending(true);
    setFailed(false);
    const result = await settlePromise(() => changeAccount(session ? "logout" : "login"));
    setPending(false);
    setFailed(result._tag !== "Success");
    if (result._tag === "Success" && session) setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>T3 Connect</DialogTitle>
          <DialogDescription>
            {session ? (
              <T>
                Choose a remote computer. Signing out removes its T3 Connect routes from R3Code.
              </T>
            ) : (
              <T>
                Use the email address of your existing account. R3Code keeps its own session in
                macOS Keychain.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {session && open ? (
            <CloudEnvironmentConnectRows
              primaryEnvironmentId={null}
              savedEnvironments={environments}
              showSavedEnvironments
              refreshWhileEmpty
              empty={<T>Waiting for your computer…</T>}
            />
          ) : null}
          {failed ? (
            <p role="alert" className="text-sm text-destructive">
              <T>
                Could not complete authentication. Check your connection and code, or use the
                official web app from the Connection menu.
              </T>
            </p>
          ) : null}
          <Button disabled={pending} onClick={() => void update()}>
            {pending ? <T>Connecting…</T> : session ? <T>Sign out</T> : <T>Continue with email</T>}
          </Button>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
