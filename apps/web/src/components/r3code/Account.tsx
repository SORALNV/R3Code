import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import { T } from "gt-react";
import { useEffect, useRef, useState } from "react";
import {
  activateManagedRelayAuthentication,
  cleanUpManagedRelayAccount,
  deactivateManagedRelayAuthentication,
} from "~/cloud/managedAuth";
import { clearPendingMenuEvent, takePendingMenuEvents } from "./menuEvents";
import { isTransientSessionError, nextSessionRestoreRetryDelayMs, requestSession } from "./session";
import { useReducedEffects } from "./smoothTextSettings";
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

type AccountAction = "restore" | "login" | "logout";
type AppliedAccountAction = "active" | "cancelled" | "signed-out";

// Share one restore across StrictMode mounts. No credentials live in web storage.
let restore: Promise<AppliedAccountAction | undefined> | undefined;
let operationGeneration = 0;

async function changeAccount(
  action: AccountAction,
  generation = operationGeneration,
): Promise<AppliedAccountAction | undefined> {
  if (!r3) return undefined;
  const next = await requestSession(r3, action);
  // Never apply a delayed answer over an explicit login, logout, or account switch.
  if (generation !== operationGeneration) return undefined;
  if (next.status === "cancelled") return "cancelled";
  if (next.status === "signed-out") {
    deactivateManagedRelayAuthentication();
    await cleanUpManagedRelayAccount();
    return "signed-out";
  }
  activateManagedRelayAuthentication(next.account, next.readToken);
  return "active";
}

function restoreSession(): Promise<AppliedAccountAction | undefined> {
  if (!restore) {
    const generation = operationGeneration;
    const pending = changeAccount("restore", generation);
    restore = pending;
    const clear = () => {
      if (restore === pending) restore = undefined;
    };
    void pending.then(clear, clear);
  }
  return restore;
}

function startExplicitChange(action: "login" | "logout") {
  operationGeneration += 1;
  const generation = operationGeneration;
  restore = undefined;
  return changeAccount(action, generation);
}

function isOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

export default function Account() {
  const navigate = useNavigate();
  const [reducedEffects] = useReducedEffects();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the native document root in sync with the device preference.
  useEffect(() => {
    document.documentElement.toggleAttribute("data-r3-reduced-effects", reducedEffects);
    return () => document.documentElement.removeAttribute("data-r3-reduced-effects");
  }, [reducedEffects]);
  const { environments } = useEnvironments();
  const session = useAtomValue(managedRelaySessionAtom);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  const explicitActionRef = useRef(0);
  const retryRestoreRef = useRef<() => void>(() => {});

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to the macOS menu, including events queued before this view mounted.
  useEffect(() => {
    const account = () => {
      clearPendingMenuEvent("account");
      setOpen(true);
    };
    const settings = () => {
      clearPendingMenuEvent("environments");
      setOpen(false);
      void navigate({ to: "/settings/connections" });
    };
    const general = () => {
      setOpen(false);
      void navigate({ to: "/settings" });
    };
    window.addEventListener("r3-settings", general);
    window.addEventListener("r3-account", account);
    window.addEventListener("r3-environments", settings);
    for (const event of takePendingMenuEvents()) {
      if (event === "account") account();
      else settings();
    }
    return () => {
      window.removeEventListener("r3-settings", general);
      window.removeEventListener("r3-account", account);
      window.removeEventListener("r3-environments", settings);
    };
  }, [navigate]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restores the Keychain session with bounded retry and attaches it once.
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let running = false;
    let retryNeeded = false;
    let allowedAction = explicitActionRef.current;
    const canRestore = () => current && explicitActionRef.current === allowedAction;

    const clearTimer = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const scheduleRetry = () => {
      clearTimer();
      if (!isOnline()) return;
      const delay = nextSessionRestoreRetryDelayMs(attempts);
      if (delay === null) return;
      attempts += 1;
      timer = setTimeout(() => {
        timer = undefined;
        if (canRestore() && isOnline()) void runRestore();
      }, delay);
    };

    const runRestore = async () => {
      if (running || !canRestore()) return;
      running = true;
      setPending(true);
      setFailed(false);
      const result = await settlePromise(() => restoreSession());
      running = false;
      if (!canRestore()) return;
      setPending(false);
      if (result._tag === "Success") {
        retryNeeded = false;
        setFailed(false);
        return;
      }
      setFailed(true);
      const failure = Cause.squash(result.cause);
      setOffline(!isOnline() || failure === "network");
      retryNeeded = isTransientSessionError(failure);
      if (retryNeeded) scheduleRetry();
    };

    const onOnline = () => {
      if (!canRestore() || !retryNeeded) return;
      clearTimer();
      attempts = 0;
      void runRestore();
    };

    retryRestoreRef.current = () => {
      if (!current) return;
      allowedAction = explicitActionRef.current;
      clearTimer();
      attempts = 0;
      void runRestore();
    };
    window.addEventListener("online", onOnline);
    void runRestore();
    return () => {
      current = false;
      retryRestoreRef.current = () => {};
      clearTimer();
      window.removeEventListener("online", onOnline);
    };
  }, []);

  async function update(action: "login" | "logout") {
    explicitActionRef.current += 1;
    setPending(true);
    setFailed(false);
    const result = await settlePromise(() => startExplicitChange(action));
    setPending(false);
    setOffline(
      !isOnline() || (result._tag === "Failure" && Cause.squash(result.cause) === "network"),
    );
    setFailed(result._tag !== "Success");
    if (result._tag === "Success" && action === "logout" && result.value === "signed-out") {
      setOpen(false);
    }
  }

  function retryRestore() {
    explicitActionRef.current += 1;
    setFailed(false);
    setPending(true);
    retryRestoreRef.current();
  }

  const showRetry = failed && !session;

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
              {offline ? (
                <T>
                  Network unavailable. Reconnect to retry. Your saved connections are unchanged.
                </T>
              ) : (
                <T>
                  Could not complete authentication. Check your connection and code, or use the
                  official web app from the Connection menu.
                </T>
              )}
            </p>
          ) : null}
          {showRetry ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button disabled={pending} onClick={retryRestore}>
                {pending ? <T>Connecting…</T> : <T>Retry</T>}
              </Button>
              <Button variant="outline" disabled={pending} onClick={() => void update("login")}>
                <T>Continue with email</T>
              </Button>
            </div>
          ) : (
            <Button disabled={pending} onClick={() => void update(session ? "logout" : "login")}>
              {pending ? (
                <T>Connecting…</T>
              ) : session ? (
                <T>Sign out</T>
              ) : (
                <T>Continue with email</T>
              )}
            </Button>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
