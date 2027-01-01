import { useGT } from "gt-react";
import { ChevronRightIcon, MicIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { Kbd } from "../ui/kbd";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useVoiceSettings } from "./voiceSettings";

/** Voice input switch and key capture, beside the Machine clouds menu in the project scope popup. */
export function VoiceInputSettingsMenu() {
  const gt = useGT();
  const view = useOwnerWindow();
  const { enabled, setEnabled, key, setKey } = useVoiceSettings();
  const [capturing, setCapturing] = useState(false);
  const captureButtonRef = useRef<HTMLButtonElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the next key while key capture is active
  useEffect(() => {
    if (!capturing) return;
    captureButtonRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        setCapturing(false);
        return;
      }
      const code = event.code || event.key;
      if (!code) return;
      setKey(code);
      setCapturing(false);
    };
    view.addEventListener("keydown", onKeyDown, true);
    return () => view.removeEventListener("keydown", onKeyDown, true);
  }, [capturing, setKey, view]);

  return (
    <Menu>
      <div className="shrink-0 border-t border-border/70 p-1">
        <MenuTrigger
          render={
            <button
              type="button"
              className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-left text-base outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-7 sm:text-sm"
            />
          }
        >
          <MicIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{gt`Voice input`}</span>
          <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </MenuTrigger>
      </div>
      <MenuPopup side="right" align="end">
        <MenuCheckboxItem
          variant="switch"
          checked={enabled}
          onCheckedChange={(checked) => setEnabled(checked)}
        >
          <span className="flex min-w-0 items-center justify-between gap-3">
            <span className="truncate">{gt`Enabled`}</span>
            <span className="text-2xs text-muted-foreground">{enabled ? gt`ON` : gt`OFF`}</span>
          </span>
        </MenuCheckboxItem>
        <button
          ref={captureButtonRef}
          type="button"
          data-keybinding-capture={capturing ? "" : undefined}
          onClick={() => setCapturing((value) => !value)}
          className="flex min-h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1 text-left text-base text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-7 sm:text-sm"
        >
          <span className="min-w-0 truncate">
            {capturing ? gt`Press a key…` : gt`Record next key`}
          </span>
          {capturing ? null : <Kbd>{key}</Kbd>}
        </button>
      </MenuPopup>
    </Menu>
  );
}
