import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { CommandId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { useRouter } from "@tanstack/react-router";
import { MessageSquareTextIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useState } from "react";

import { connectionAtomRuntime } from "~/connection/runtime";
import { newThreadId, randomUUID } from "~/lib/utils";
import { resolveProjectDefaultProviderModelSelection } from "~/providerInstances";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { environmentServerConfigsAtom } from "~/state/server";
import { useProjects, useQuietThreadShells } from "~/state/entities";
import { useScratchProject } from "~/hooks/useScratchProject";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import {
  isR3CodeSettingsThread,
  R3CODE_SETTINGS_THREAD_GROUP_ID,
  R3CODE_SETTINGS_THREAD_TITLE,
} from "./settingsThread";

const launchSettingsChat = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "r3code:launch-settings-chat",
  tag: ORCHESTRATION_V2_WS_METHODS.launchThread,
});

export function SettingsChatLauncher({ thread }: { thread: ScopedThreadRef | null }) {
  const gt = useGT();
  const router = useRouter();
  const shells = useQuietThreadShells();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const { openScratchProject } = useScratchProject();
  const launch = useAtomCommand(launchSettingsChat, { reportFailure: true });
  const [pending, setPending] = useState(false);

  const environmentId =
    thread?.environmentId ?? primaryEnvironmentId ?? environments[0]?.environmentId;
  const existing = shells.find(
    (shell) => shell.environmentId === environmentId && isR3CodeSettingsThread(shell),
  );

  const open = async () => {
    if (existing) {
      await router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(existing.environmentId, existing.id)),
      });
      return;
    }
    if (!environmentId) return;

    const project =
      (await openScratchProject(environmentId)) ??
      projects.find(
        (candidate) => candidate.environmentId === environmentId && candidate.archivedAt == null,
      );
    if (!project) return;

    const config = configs.get(environmentId);
    const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
    const providers = config?.providers ?? [];
    const projectSettings = resolveProjectSettings(settings, project.id, project);
    const resolved = resolveNewThreadModelSelection({
      defaultSelection: projectSettings.settings.defaultModelSelection ?? null,
      fallbackSelection: settings.fallbackModelSelection ?? null,
      providers,
      now: Date.now(),
      settings,
      projectId: project.id,
    });
    const modelSelection =
      resolved.selection ??
      resolveProjectDefaultProviderModelSelection(providers, settings, project.id);
    if (!modelSelection) {
      toastManager.add({
        type: "error",
        title: gt`Could not open settings chat`,
        description: gt`No model is available yet. Configure a provider first.`,
      });
      return;
    }

    const threadId = newThreadId();
    const result = await launch({
      environmentId,
      input: {
        commandId: CommandId.make(randomUUID()),
        creationSource: "web",
        generateTitle: false,
        workspaceStrategy: { type: "root" },
        threadId,
        projectId: project.id,
        title: R3CODE_SETTINGS_THREAD_TITLE,
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        group: { id: R3CODE_SETTINGS_THREAD_GROUP_ID, name: R3CODE_SETTINGS_THREAD_TITLE },
      },
    });
    if (result._tag !== "Success") return;
    await router.navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId, threadId },
    });
  };

  return (
    <Button
      variant="ghost-muted"
      size="compact"
      className="w-full min-w-0 justify-start overflow-hidden pointer-coarse:mt-3 pointer-coarse:h-11"
      onClick={() => {
        if (pending) return;
        setPending(true);
        void open()
          .catch(() => toastManager.add({ type: "error", title: gt`Could not open settings chat` }))
          .finally(() => setPending(false));
      }}
      disabled={pending}
      aria-label={gt`Settings chat`}
    >
      <MessageSquareTextIcon />
      <span className="truncate">{gt`Settings chat`}</span>
    </Button>
  );
}
