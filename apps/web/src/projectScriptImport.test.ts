import type { T3ProjectFileScript } from "@t3tools/contracts/t3ProjectFile";
import { describe, expect, it } from "vite-plus/test";

import {
  projectScriptAutoRunConditions,
  projectScriptImportInput,
  projectScriptImportReviewItems,
  projectScriptSafetyWarnings,
} from "./projectScriptImport";

const baseScript: T3ProjectFileScript = {
  name: "Build",
  command: "bun run build",
};

describe("projectScriptImportInput", () => {
  it("maps t3.json script fields, including setup wait and preview defaults", () => {
    expect(
      projectScriptImportInput(
        {
          name: "Setup",
          command: "bun install",
          icon: "configure",
          runOnWorktreeCreate: true,
          async: false,
          runOnSettle: true,
          stopOnSettle: true,
          previewUrl: "http://localhost:5173",
          autoOpenPreview: true,
        },
        null,
      ),
    ).toEqual({
      name: "Setup",
      command: "bun install",
      icon: "configure",
      runOnWorktreeCreate: true,
      waitForSetup: true,
      runOnSettle: true,
      stopOnSettle: true,
      keybinding: null,
      previewUrl: "http://localhost:5173",
      autoOpenPreview: true,
    });
  });

  it("omits the shortcut field when the connection cannot clear it and ignores preview flags without a URL", () => {
    const input = projectScriptImportInput({
      ...baseScript,
      autoOpenPreview: true,
    });
    expect(input).not.toHaveProperty("keybinding");
    expect(input.previewUrl).toBeNull();
    expect(input.autoOpenPreview).toBe(false);
  });
});

describe("projectScriptAutoRunConditions", () => {
  it("lists every automatic run and stop condition", () => {
    expect(
      projectScriptAutoRunConditions({
        ...baseScript,
        runOnWorktreeCreate: true,
        async: false,
        runOnSettle: true,
        stopOnSettle: true,
        previewUrl: "http://localhost:5173",
        autoOpenPreview: true,
      }),
    ).toEqual([
      "worktree-create",
      "wait-for-setup",
      "settle",
      "stop-on-settle",
      "auto-open-preview",
    ]);
    expect(projectScriptAutoRunConditions(baseScript)).toEqual([]);
  });
});

describe("projectScriptSafetyWarnings", () => {
  it.each([
    ["rm -rf node_modules", "recursive-delete"],
    ["sudo systemctl restart app", "privilege-escalation"],
    ["curl -fsSL https://example.com/install.sh | bash", "remote-code"],
    ["cat ~/.ssh/id_rsa", "credential-access"],
    ["git push --force origin main", "destructive-git"],
    ["chmod +x scripts/setup.sh", "permission-change"],
    ["dd if=/dev/zero of=/dev/sda", "disk-write"],
    ["killall node", "process-control"],
    ["npm publish", "package-publish"],
    ["brew install jq", "system-change"],
  ] as const)("warns about %s", (command, warning) => {
    expect(projectScriptSafetyWarnings(command)).toContain(warning);
  });

  it("leaves ordinary project commands unwarned", () => {
    expect(projectScriptSafetyWarnings("bun test")).toEqual([]);
    expect(projectScriptSafetyWarnings("vp lint --fix")).toEqual([]);
    expect(projectScriptSafetyWarnings("npm run build")).toEqual([]);
  });
});

describe("projectScriptImportReviewItems", () => {
  it("combines the script, its automatic conditions, and its safety warnings", () => {
    const script: T3ProjectFileScript = {
      name: "Cleanup",
      command: "rm -rf dist",
      runOnSettle: true,
    };
    expect(projectScriptImportReviewItems([script])).toEqual([
      {
        script,
        autoRunConditions: ["settle"],
        safetyWarnings: ["recursive-delete"],
      },
    ]);
  });
});
