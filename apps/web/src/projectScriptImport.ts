import type { T3ProjectFileScript } from "@t3tools/contracts/t3ProjectFile";

import type { NewProjectScriptInput } from "./components/projectScriptEditor";

export type ProjectScriptAutoRunCondition =
  | "worktree-create"
  | "wait-for-setup"
  | "settle"
  | "stop-on-settle"
  | "auto-open-preview";

export type ProjectScriptSafetyWarning =
  | "recursive-delete"
  | "privilege-escalation"
  | "remote-code"
  | "credential-access"
  | "destructive-git"
  | "permission-change"
  | "disk-write"
  | "process-control"
  | "package-publish"
  | "system-change";

export interface ProjectScriptImportReviewItem {
  readonly script: T3ProjectFileScript;
  readonly autoRunConditions: ReadonlyArray<ProjectScriptAutoRunCondition>;
  readonly safetyWarnings: ReadonlyArray<ProjectScriptSafetyWarning>;
}

const SENSITIVE_COMMAND_PATTERNS: ReadonlyArray<{
  readonly warning: ProjectScriptSafetyWarning;
  readonly pattern: RegExp;
}> = [
  {
    warning: "recursive-delete",
    pattern:
      /\b(?:rm\b[^\n;&|]*(?:\s-[^\s]*[rf][^\s]*|\s--recursive\b|\s--force\b)|rmdir\s+\/s\b|rd\s+\/s\b|del\s+\/s\b|Remove-Item\b[^\n]*-Recurse\b)/i,
  },
  {
    warning: "privilege-escalation",
    pattern: /\b(?:sudo|doas|su|runas|pkexec)\b/i,
  },
  {
    warning: "remote-code",
    pattern:
      /(?:\b(?:curl|wget|fetch)\b[^\n|;&]*(?:\||&&)\s*(?:sudo\s+)?(?:ba|z|da|k|fi)?sh\b)|(?:\b(?:ba|z|da|k|fi)?sh\s+-c\b)|(?:\beval\b)|(?:\b(?:source|\.)\s+<\()/i,
  },
  {
    warning: "credential-access",
    pattern:
      /(?:^|[\s"'`=])(?:~\/|\$HOME\/)?(?:\.ssh|\.aws|\.env|\.netrc)\b|\bid_(?:rsa|ed25519|ecdsa)\b|\bkeychain\b|\bsecurity\s+find-(?:generic|internet)-password\b/i,
  },
  {
    warning: "destructive-git",
    pattern:
      /\bgit\s+(?:push\b[^\n;&|]*(?:\s--force(?:-with-lease)?\b|\s-[a-zA-Z]*f\b)|reset\s+--hard\b|clean\s+[^\n;&|]*-[a-zA-Z]*f\b|checkout\s+--\s+\.)/i,
  },
  {
    warning: "permission-change",
    pattern: /\b(?:chmod|chown|chgrp|setfacl|icacls)\b/i,
  },
  {
    warning: "disk-write",
    pattern: /\b(?:dd|mkfs(?:\.[a-z0-9]+)?|fdisk|parted|sfdisk|wipefs)\b|\bdiskutil\s+erase\b/i,
  },
  {
    warning: "process-control",
    pattern: /\b(?:killall|pkill|kill|shutdown|reboot|halt|poweroff|taskkill)\b/i,
  },
  {
    warning: "package-publish",
    pattern: /\b(?:npm|pnpm|yarn|bun)\s+publish\b/i,
  },
  {
    warning: "system-change",
    pattern:
      /\b(?:apt|apt-get|brew|pacman|yum|dnf|apk|choco|winget)\s+(?:install|remove|uninstall|upgrade|update)\b|\bsystemctl\s+(?:start|stop|restart|enable|disable)\b|\blaunchctl\s+(?:load|unload|bootstrap|bootout)\b/i,
  },
];

export function projectScriptImportInput(
  fileScript: T3ProjectFileScript,
  keybinding?: string | null,
): NewProjectScriptInput {
  return {
    name: fileScript.name,
    command: fileScript.command,
    icon: fileScript.icon ?? "play",
    runOnWorktreeCreate: fileScript.runOnWorktreeCreate ?? false,
    waitForSetup: fileScript.runOnWorktreeCreate === true && fileScript.async === false,
    runOnSettle: fileScript.runOnSettle ?? false,
    stopOnSettle: fileScript.stopOnSettle ?? false,
    ...(keybinding === undefined ? {} : { keybinding }),
    previewUrl: fileScript.previewUrl ?? null,
    autoOpenPreview: fileScript.previewUrl ? (fileScript.autoOpenPreview ?? false) : false,
  };
}

export function projectScriptAutoRunConditions(
  script: T3ProjectFileScript,
): ReadonlyArray<ProjectScriptAutoRunCondition> {
  const conditions: ProjectScriptAutoRunCondition[] = [];
  if (script.runOnWorktreeCreate === true) {
    conditions.push("worktree-create");
    if (script.async === false) conditions.push("wait-for-setup");
  }
  if (script.runOnSettle === true) conditions.push("settle");
  if (script.stopOnSettle === true) conditions.push("stop-on-settle");
  if (script.previewUrl !== undefined && script.autoOpenPreview === true) {
    conditions.push("auto-open-preview");
  }
  return conditions;
}

export function projectScriptSafetyWarnings(
  command: string,
): ReadonlyArray<ProjectScriptSafetyWarning> {
  return SENSITIVE_COMMAND_PATTERNS.filter(({ pattern }) => pattern.test(command)).map(
    ({ warning }) => warning,
  );
}

export function projectScriptImportReviewItems(
  scripts: ReadonlyArray<T3ProjectFileScript>,
): ReadonlyArray<ProjectScriptImportReviewItem> {
  return scripts.map((script) => ({
    script,
    autoRunConditions: projectScriptAutoRunConditions(script),
    safetyWarnings: projectScriptSafetyWarnings(script.command),
  }));
}
