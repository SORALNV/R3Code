import { useGT } from "gt-react";
import { ChevronRightIcon, TypeIcon } from "lucide-react";

import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useSmoothTextEnabled } from "./smoothTextSettings";

/** Smooth text reveal switch, beside the Voice input menu in the project scope popup. */
export function SmoothTextSettingsMenu() {
  const gt = useGT();
  const [enabled, setEnabled] = useSmoothTextEnabled();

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
          <TypeIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{gt`Smooth text`}</span>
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
      </MenuPopup>
    </Menu>
  );
}
