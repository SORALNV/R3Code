import { useAtomValue } from "@effect/atom-react";
import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import { T } from "gt-react";
import { ActivityIcon, CloudIcon } from "lucide-react";
import { useState } from "react";
import { AddEnvironmentDialog } from "../settings/AddEnvironmentDialog";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { openAccount } from "./runtime";

export function RemoteHome() {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signedIn = useAtomValue(managedRelaySessionAtom) !== null;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-auto scrollbar-gutter-both">
      <WorkspacePageHeader electron={false} className="border-b border-border">
        <span className="text-sm font-medium">
          <T>R3Code</T>
        </span>
      </WorkspacePageHeader>
      <div className="m-auto w-full max-w-md space-y-5 px-6 py-10">
        <ActivityIcon className="size-8 text-muted-foreground" />
        <h1 className="text-xl font-semibold tracking-tight">
          <T>Connect to your Mac Studio</T>
        </h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          <T>
            Projects, terminals and agents run on the remote computer. Use the same T3 Connect
            account as your host or paste a private pairing link.
          </T>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={openAccount}>
            <CloudIcon />
            {signedIn ? <T>Show computers</T> : <T>Sign in to T3 Connect</T>}
          </Button>
          <AddEnvironmentDialog
            open={open}
            routeTarget={null}
            error={error}
            savedEnvironments={[]}
            onOpenChange={setOpen}
            onErrorChange={setError}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          <T>R3Code is an unofficial client based on T3 Code.</T>
        </p>
      </div>
    </SidebarInset>
  );
}
