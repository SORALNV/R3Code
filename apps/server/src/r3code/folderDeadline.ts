import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { WorkspaceFoldersError } from "@t3tools/contracts/workspaceFolders";
import * as Effect from "effect/Effect";

// A blocked discovery otherwise owns the thread's outbox lane indefinitely.
// Keep ordinary macOS permission delays within the budget. Never invent an empty scan.
const budgetMs = 30_000;

export const withFolderDeadline = (
  stage: "tracked folders" | "submodules" | "checkout roots",
  projectId: ProjectId,
) =>
  Effect.timeoutOrElse({
    duration: budgetMs,
    orElse: () =>
      Effect.logWarning("Workspace discovery timed out", { projectId, stage, budgetMs }).pipe(
        Effect.andThen(
          Effect.fail(
            new WorkspaceFoldersError({
              operation: "scan",
              detail: `Timed out reading ${stage} after ${budgetMs / 1000} seconds. Check that tracked folders, cloud files and mounted drives are available before retrying. No scan result was assumed.`,
            }),
          ),
        ),
      ),
  });
