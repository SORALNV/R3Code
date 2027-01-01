import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useGT, useMessages } from "gt-react";
import { ArchiveIcon } from "lucide-react";
import { useState } from "react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { readLocalApi } from "../../localApi";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { archiveAll, archiveFailureMessage, archiveQuestion } from "./archiveCompleted.logic";

/** Archives all threads of the "Done" section in one go. */
export function ArchiveCompleted({
  threads,
}: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { archiveThread } = useThreadActions();
  const [running, setRunning] = useState(false);
  if (threads.length === 0) return null;

  const archive = async () => {
    const confirmed = await readLocalApi()?.dialogs.confirm(archiveQuestion(threads.length, m));
    if (!confirmed) return;
    setRunning(true);
    const failures = await archiveAll(threads, async (thread) => {
      const result = await archiveThread(scopeThreadRef(thread.environmentId, thread.id));
      return result._tag !== "Failure";
    }).finally(() => setRunning(false));
    if (failures > 0)
      toastManager.add(
        stackedThreadToast({ type: "error", title: archiveFailureMessage(failures, m) }),
      );
  };

  return (
    <SharedTooltipTrigger
      side="top"
      label={gt`Archive all`}
      render={
        <button
          type="button"
          aria-label={gt`Archive all`}
          aria-busy={running}
          disabled={running}
          onClick={() => void archive()}
          className="absolute inset-y-1 right-12 flex w-6 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground transition-colors hover:bg-foreground/12 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring active:bg-foreground/20 disabled:cursor-default disabled:opacity-60"
        />
      }
    >
      <ArchiveIcon aria-hidden className="size-3.5" />
    </SharedTooltipTrigger>
  );
}
