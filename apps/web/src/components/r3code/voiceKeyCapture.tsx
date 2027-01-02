import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import {
  capturedVoiceKey,
  hasOtherModifier,
  isModifierKey,
  isUsableVoiceKey,
} from "./voiceKeyLogic";
import { useVoiceSettings } from "./voiceSettings";

/** Records the next single key for global dictation; combos and unusable keys are ignored. */
export function VoiceKeyCaptureButton() {
  const gt = useGT();
  const view = useOwnerWindow();
  const { key, setKey } = useVoiceSettings();
  const [capturing, setCapturing] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the next key while key capture is active
  useEffect(() => {
    if (!capturing) return;
    buttonRef.current?.focus();
    let pendingModifier: string | null = null;
    const stop = () => {
      pendingModifier = null;
      setCapturing(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        stop();
        return;
      }
      const code = event.code;
      if (isModifierKey(code)) {
        pendingModifier = hasOtherModifier(event, code) ? null : code;
        return;
      }
      pendingModifier = null;
      const captured = capturedVoiceKey(event);
      if (captured === null) return;
      setKey(captured);
      setCapturing(false);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (pendingModifier === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.code !== pendingModifier) return;
      const captured = isUsableVoiceKey(event.code) ? event.code : null;
      pendingModifier = null;
      if (captured === null) return;
      setKey(captured);
      setCapturing(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && buttonRef.current?.contains(event.target)) return;
      stop();
    };
    const onBlur = () => stop();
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
  }, [capturing, setKey, view]);

  return (
    <div className="flex items-center gap-2">
      <Button
        ref={buttonRef}
        type="button"
        size="sm"
        variant="outline"
        data-keybinding-capture={capturing ? "" : undefined}
        onClick={() => setCapturing((value) => !value)}
      >
        {capturing ? gt`Press a key…` : gt`Record next key`}
      </Button>
      {capturing ? null : <Kbd>{key}</Kbd>}
    </div>
  );
}
