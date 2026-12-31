import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { T3ProjectFileScript } from "@t3tools/contracts/t3ProjectFile";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { serverEnvironment } from "~/state/server";
import { environmentSession } from "~/state/session";
import ProjectScriptsControl from "./ProjectScriptsControl";

const environmentId = EnvironmentId.make("test");

const fileScripts: ReadonlyArray<T3ProjectFileScript> = [
  {
    name: "Lint",
    command: "bun test",
    runOnWorktreeCreate: true,
    async: false,
  },
  {
    name: "Clean",
    command: "rm -rf dist",
    runOnSettle: true,
  },
];

function setup() {
  const configSpy = vi
    .spyOn(serverEnvironment, "configValueAtom")
    .mockReturnValue(Atom.make<unknown>(null) as never);
  const sessionSpy = vi
    .spyOn(environmentSession, "sessionStateAtom")
    .mockReturnValue(Atom.make(AsyncResult.initial()) as never);
  const onAddScript = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
  return {
    onAddScript,
    [Symbol.dispose]: () => {
      configSpy.mockRestore();
      sessionSpy.mockRestore();
    },
  };
}

async function openActionsMenu() {
  await userEvent.click(page.getByRole("button", { name: "Project actions" }));
  await expect.element(page.getByRole("menuitem", { name: /Lint/ })).toBeVisible();
}

describe("ProjectScriptsControl t3.json import review", () => {
  it("requires review confirmation for a single import and cancels without importing", async () => {
    using fixture = setup();
    const { onAddScript } = fixture;
    await using _screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ProjectScriptsControl
          environmentId={environmentId}
          scripts={[]}
          fileScripts={fileScripts}
          onAddScript={onAddScript}
          onUpdateScript={vi.fn()}
          onDeleteScript={vi.fn()}
        />
      </RegistryContext.Provider>,
    );

    await openActionsMenu();
    await userEvent.click(page.getByRole("menuitem", { name: /Lint/ }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect.element(page.getByText("bun test")).toBeVisible();
    await expect
      .element(page.getByText("Runs automatically when a worktree is created"))
      .toBeVisible();
    expect(onAddScript).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    expect(onAddScript).not.toHaveBeenCalled();

    await openActionsMenu();
    await userEvent.click(page.getByRole("menuitem", { name: /Lint/ }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Import action" }));
    await vi.waitFor(() => expect(onAddScript).toHaveBeenCalledTimes(1));
    expect(onAddScript).toHaveBeenCalledExactlyOnceWith({
      name: "Lint",
      command: "bun test",
      icon: "play",
      runOnWorktreeCreate: true,
      waitForSetup: true,
      runOnSettle: false,
      stopOnSettle: false,
      previewUrl: null,
      autoOpenPreview: false,
    });
  });

  it("reviews every script in a bulk import before importing them in order", async () => {
    using fixture = setup();
    const { onAddScript } = fixture;
    await using _screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ProjectScriptsControl
          environmentId={environmentId}
          scripts={[]}
          fileScripts={fileScripts}
          onAddScript={onAddScript}
          onUpdateScript={vi.fn()}
          onDeleteScript={vi.fn()}
        />
      </RegistryContext.Provider>,
    );

    await openActionsMenu();
    await userEvent.click(page.getByRole("menuitem", { name: /Import all 2 from t3\.json/ }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    await expect.element(page.getByText("bun test")).toBeVisible();
    await expect.element(page.getByText("rm -rf dist")).toBeVisible();
    await expect.element(page.getByText("Sensitive operation")).toBeVisible();
    expect(onAddScript).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Import 2 actions anyway" }));
    await vi.waitFor(() => expect(onAddScript).toHaveBeenCalledTimes(2));
    expect(onAddScript.mock.calls.map(([input]) => input.name)).toEqual(["Lint", "Clean"]);
  });
});
