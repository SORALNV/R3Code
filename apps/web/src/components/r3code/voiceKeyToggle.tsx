import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import {
  composerTargetKey,
  readComposerDraftPrompt,
  resolveLiveComposerDraftTarget,
  useComposerDraftStore,
  type DraftId,
} from "../../composerDraftStore";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { isEditableFocused } from "../../lib/editableFocus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { isInsideKeybindingCapture } from "../../shortcuts/dispatcher";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  type ThreadRouteTarget,
} from "../../threadRoutes";
import { useEnvironmentSpeechInput } from "../../speech/useEnvironmentSpeechInput";
import { useVoiceSettings } from "./voiceSettings";
import { hasOtherModifier, isModifierKey, isUsableVoiceKey } from "./voiceKeyLogic";

export type VoiceKeySpeech = {
  readonly available: boolean;
  readonly state: VoiceInputState;
  readonly disabled?: boolean | undefined;
  start(): Promise<void>;
  stop(): Promise<void>;
  cancel(): void;
};

export type VoiceKeyToggleTarget = {
  readonly routeTarget: ThreadRouteTarget;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectName: string | null;
  readonly label: string | null;
};

function isIgnoredTarget(view: Window, target: EventTarget | null) {
  const focused = view.document.activeElement;
  return (
    isEditableFocused(target) ||
    isEditableFocused(focused) ||
    isInsideKeybindingCapture(target) ||
    isInsideKeybindingCapture(focused)
  );
}

function VoiceKeyListener(props: {
  readonly speech: VoiceKeySpeech;
  readonly disabled?: boolean | undefined;
  readonly voiceKey: string;
}) {
  const view = useOwnerWindow();
  const latest = useRef(props);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the current speech actions to the window keyboard listener
  useEffect(() => {
    latest.current = props;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the global single-key dictation listener
  useEffect(() => {
    const held = new Set<string>();
    let configuredDown: string | null = null;
    let pendingToggle = false;
    let startedByPress = false;

    const cancelStarted = () => {
      if (!startedByPress) return;
      startedByPress = false;
      latest.current.speech.cancel();
    };

    const cancelPending = () => {
      pendingToggle = false;
      cancelStarted();
    };

    const toggle = () => {
      const { speech, disabled, voiceKey } = latest.current;
      if (!isUsableVoiceKey(voiceKey)) return;
      if (speech.state.phase === "recording") {
        void speech.stop();
        return;
      }
      const canStart =
        (speech.state.phase === "idle" || speech.state.phase === "error") &&
        speech.available &&
        disabled !== true;
      if (!canStart) return;
      startedByPress = true;
      void speech.start();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      const { voiceKey } = latest.current;
      if (!isUsableVoiceKey(voiceKey)) return;
      if (event.isComposing || event.keyCode === 229) return;
      if (isIgnoredTarget(view, event.target)) return;

      if (event.code === voiceKey) {
        if (event.repeat) return;
        if (hasOtherModifier(event, voiceKey)) return;
        if ([...held].some((code) => code !== voiceKey)) return;
        configuredDown = voiceKey;
        held.add(voiceKey);
        pendingToggle = false;
        startedByPress = false;
        if (isModifierKey(voiceKey)) {
          pendingToggle = true;
          return;
        }
        toggle();
        return;
      }

      const code = event.code || event.key;
      if (code) held.add(code);
      if (configuredDown !== null) cancelPending();
    };

    const onKeyUp = (event: KeyboardEvent) => {
      held.delete(event.code);
      if (configuredDown !== event.code) return;
      configuredDown = null;
      if (pendingToggle) {
        pendingToggle = false;
        toggle();
      }
      startedByPress = false;
    };

    const onPointerDown = () => {
      if (configuredDown !== null) cancelPending();
    };

    const onBlur = () => {
      cancelPending();
      held.clear();
      configuredDown = null;
    };

    view.addEventListener("keydown", onKeyDown, true);
    view.addEventListener("keyup", onKeyUp, true);
    view.addEventListener("pointerdown", onPointerDown, true);
    view.addEventListener("blur", onBlur);
    return () => {
      view.removeEventListener("keydown", onKeyDown, true);
      view.removeEventListener("keyup", onKeyUp, true);
      view.removeEventListener("pointerdown", onPointerDown, true);
      view.removeEventListener("blur", onBlur);
    };
  }, [view]);

  return null;
}

function ActiveThreadVoiceKeySpeech(props: {
  readonly voiceKey: string;
  readonly routeTarget: ThreadRouteTarget;
  readonly composerDraftTarget: ScopedThreadRef | DraftId;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectName: string | null;
  readonly label: string | null;
}) {
  const navigate = useNavigate();
  const canOperateThread = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const open = () => {
    if (props.routeTarget.kind === "server") {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(props.routeTarget.threadRef),
      });
      return;
    }
    void navigate({
      to: "/draft/$draftId",
      params: buildDraftThreadRouteParams(props.routeTarget.draftId),
    });
  };
  const speech = useEnvironmentSpeechInput({
    environmentId: props.environmentId,
    projectId: props.projectId,
    projectName: props.projectName,
    ownerKey: composerTargetKey(props.composerDraftTarget),
    disabled: !canOperateThread,
    label: props.label,
    presented: false,
    readsActivity: false,
    offerSetup: false,
    inlineSetup: true,
    allowDraftEdits: true,
    persistentDraft: {
      readStoredText: () => readComposerDraftPrompt(props.composerDraftTarget),
      commitStoredText: (text) => {
        const live = resolveLiveComposerDraftTarget(props.composerDraftTarget);
        if (live !== null) useComposerDraftStore.getState().setPrompt(live, text);
      },
      open,
    },
    readDraft: () => {
      const text = readComposerDraftPrompt(props.composerDraftTarget) ?? "";
      return { text, selection: { start: text.length, end: text.length } };
    },
    commitDraft: (text) => {
      const live = resolveLiveComposerDraftTarget(props.composerDraftTarget);
      if (live !== null) useComposerDraftStore.getState().setPrompt(live, text);
    },
  });
  return (
    <VoiceKeyListener speech={speech} disabled={!canOperateThread} voiceKey={props.voiceKey} />
  );
}

function RouteVoiceKeyToggle(props: { readonly voiceKey: string }) {
  const { shownTarget } = useShownThreadRouteTarget();
  const serverRef = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const draftId = shownTarget?.kind === "draft" ? shownTarget.draftId : null;
  const draftSession = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const shell = useQuietThreadShell(serverRef);
  const environmentId = serverRef?.environmentId ?? draftSession?.environmentId ?? null;
  const projectId = serverRef ? (shell?.projectId ?? null) : (draftSession?.projectId ?? null);
  const projectRef =
    environmentId !== null && projectId !== null ? scopeProjectRef(environmentId, projectId) : null;
  const project = useProject(projectRef);
  const title = shell?.title.trim() || null;
  if (shownTarget === null || environmentId === null) return null;
  const composerDraftTarget = serverRef ?? draftId;
  if (composerDraftTarget === null) return null;
  return (
    <ActiveThreadVoiceKeySpeech
      voiceKey={props.voiceKey}
      routeTarget={shownTarget}
      composerDraftTarget={composerDraftTarget}
      environmentId={environmentId}
      projectId={projectId}
      projectName={project?.title ?? null}
      label={title}
    />
  );
}

/** Single-key dictation toggle, mounted once by the main ChatView. */
export function VoiceKeyToggle(
  props: {
    readonly speech?: VoiceKeySpeech;
    readonly target?: VoiceKeyToggleTarget;
  } = {},
) {
  const { enabled, key } = useVoiceSettings();
  if (!enabled) return null;
  if (props.speech) return <VoiceKeyListener speech={props.speech} voiceKey={key} />;
  if (props.target) {
    return (
      <ActiveThreadVoiceKeySpeech
        voiceKey={key}
        routeTarget={props.target.routeTarget}
        composerDraftTarget={props.target.composerDraftTarget}
        environmentId={props.target.environmentId}
        projectId={props.target.projectId}
        projectName={props.target.projectName}
        label={props.target.label}
      />
    );
  }
  return <RouteVoiceKeyToggle voiceKey={key} />;
}
