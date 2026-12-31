import type { T3ProjectFileScript } from "@t3tools/contracts/t3ProjectFile";
import { msg, T, useMessages, Var } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import {
  projectScriptImportReviewItems,
  type ProjectScriptAutoRunCondition,
  type ProjectScriptImportReviewItem,
  type ProjectScriptSafetyWarning,
} from "~/projectScriptImport";
import { textDirection } from "~/textDirection";
import { approvalTextParts } from "@t3tools/client-runtime/state/thread-requests";
import { ScriptIcon } from "./projectScriptEditor";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";

const AUTO_RUN_CONDITION_LABELS: Record<ProjectScriptAutoRunCondition, string> = {
  "worktree-create": msg("Runs automatically when a worktree is created"),
  "wait-for-setup": msg("Waits for it to finish before the agent starts"),
  settle: msg("Runs automatically in the thread's worktree when the thread settles"),
  "stop-on-settle": msg("Stops this action when the thread settles"),
  "auto-open-preview": msg("Opens the preview automatically when this action runs"),
};

const SAFETY_WARNING_LABELS: Record<ProjectScriptSafetyWarning, string> = {
  "recursive-delete": msg("Deletes files recursively or forcefully"),
  "privilege-escalation": msg("Runs with elevated privileges"),
  "remote-code": msg("Downloads or evaluates code to execute"),
  "credential-access": msg("Accesses credentials or sensitive environment files"),
  "destructive-git": msg("Rewrites or force-pushes Git history, or discards local changes"),
  "permission-change": msg("Changes file permissions or ownership"),
  "disk-write": msg("Writes directly to disks or filesystems"),
  "process-control": msg("Stops processes or shuts down the machine"),
  "package-publish": msg("Publishes packages"),
  "system-change": msg("Changes system packages or services"),
};

export function ProjectScriptImportReviewDialog({
  scripts,
  onConfirm,
  onCancel,
}: {
  scripts: ReadonlyArray<T3ProjectFileScript> | null;
  onConfirm: (scripts: ReadonlyArray<T3ProjectFileScript>) => void;
  onCancel: () => void;
}) {
  // Keep the last reviewed commands visible while the dialog animates closed.
  const [shown, setShown] = useState<ReadonlyArray<T3ProjectFileScript> | null>(scripts);
  if (scripts !== null && scripts !== shown) {
    setShown(scripts);
  }
  const reviewedScripts = scripts ?? shown;
  const items = reviewedScripts === null ? [] : projectScriptImportReviewItems(reviewedScripts);
  const count = reviewedScripts?.length ?? 0;
  const hasSensitiveCommands = items.some((item) => item.safetyWarnings.length > 0);
  return (
    <AlertDialog
      open={scripts !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <AlertDialogPopup className="max-w-2xl">
        {reviewedScripts !== null ? (
          <>
            <AlertDialogHeader className="min-h-0">
              <AlertDialogTitle>
                {count === 1 ? (
                  <T>
                    Review action from <code>t3.json</code> before importing?
                  </T>
                ) : (
                  <T>
                    Review <Var>{count}</Var> actions from <code>t3.json</code> before importing?
                  </T>
                )}
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>
                  These commands run on this environment's machine with your permissions, outside
                  any agent sandbox. Check every command and its automatic run conditions before
                  importing.
                </T>
              </AlertDialogDescription>
              <div className="flex max-h-[min(28rem,55dvh)] min-h-0 flex-col gap-3 overflow-y-auto pt-2 text-left">
                {items.map((item) => (
                  <ProjectScriptImportReviewCard
                    key={`${item.script.name}\0${item.script.command}`}
                    item={item}
                  />
                ))}
              </div>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                variant={hasSensitiveCommands ? "destructive" : "default"}
                onClick={() => {
                  if (scripts !== null) onConfirm(scripts);
                }}
              >
                {hasSensitiveCommands ? (
                  count === 1 ? (
                    <T>Import anyway</T>
                  ) : (
                    <T>
                      Import <Var>{count}</Var> actions anyway
                    </T>
                  )
                ) : count === 1 ? (
                  <T>Import action</T>
                ) : (
                  <T>
                    Import <Var>{count}</Var> actions
                  </T>
                )}
              </Button>
            </AlertDialogFooter>
          </>
        ) : null}
      </AlertDialogPopup>
    </AlertDialog>
  );
}

function ProjectScriptImportReviewCard({ item }: { item: ProjectScriptImportReviewItem }) {
  const m = useMessages();
  const { script, autoRunConditions, safetyWarnings } = item;
  const hasAutoRunConditions = autoRunConditions.length > 0;
  const hasSensitiveCommand = safetyWarnings.length > 0;
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-xl border bg-muted/30 p-3">
      <div className="flex min-w-0 items-center gap-2">
        <ScriptIcon
          icon={script.icon ?? "play"}
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span dir={textDirection(script.name)} className="min-w-0 font-medium wrap-anywhere">
          {script.name}
        </span>
      </div>
      <pre
        dir="ltr"
        className="max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md border bg-muted/40 px-3 py-2 font-mono text-xs"
      >
        {approvalTextParts(script.command, {
          length: script.command.length,
          namedRuns: script.command.length,
          tailLength: 0,
          tailNamedRuns: 0,
        })
          .parts.map((part) => (part.named ? "⟦" + part.text + "⟧" : part.text))
          .join("")}
      </pre>
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted-foreground">
          <T>Auto-run conditions</T>
        </span>
        {hasAutoRunConditions ? (
          <ul className="list-disc space-y-0.5 pl-5 text-xs text-foreground">
            {autoRunConditions.map((condition) => (
              <li key={condition}>{m(AUTO_RUN_CONDITION_LABELS[condition])}</li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            <T>None. It only runs when you start it.</T>
          </p>
        )}
      </div>
      {hasSensitiveCommand ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden className="size-4" />
          <AlertTitle>
            <T>Sensitive operation</T>
          </AlertTitle>
          <AlertDescription>
            <ul className="list-disc space-y-0.5 pl-4">
              {safetyWarnings.map((warning) => (
                <li key={warning}>{m(SAFETY_WARNING_LABELS[warning])}</li>
              ))}
            </ul>
            {hasAutoRunConditions ? (
              <p>
                <T>This sensitive command is configured to run automatically.</T>
              </p>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
    </section>
  );
}
