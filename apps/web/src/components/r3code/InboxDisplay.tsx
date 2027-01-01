import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { ChevronRightIcon, CloudIcon } from "lucide-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { MACHINE_CLOUD_COLORS } from "./inboxDisplay.logic";

const ChosenColors = Schema.Record(Schema.String, Schema.String);
const NO_COLORS: Readonly<Record<string, string>> = {};

export const useChosenMachineColors = () =>
  useLocalStorage("r3code.sidebar.machineColors", NO_COLORS, ChosenColors);
export const useMachineNames = () =>
  useLocalStorage("r3code.sidebar.machineNames", false, Schema.Boolean);

const Sections = Schema.Array(Schema.String);
const NO_SECTIONS: ReadonlyArray<string> = [];
export function useCollapsedSections() {
  const [collapsed, setCollapsed] = useLocalStorage(
    "r3code.sidebar.collapsedSections",
    NO_SECTIONS,
    Sections,
  );
  const toggle = (id: string) =>
    setCollapsed((before) =>
      before.includes(id) ? before.filter((other) => other !== id) : [...before, id],
    );
  return [collapsed, toggle] as const;
}

const Dot = ({ color }: { readonly color: string | undefined }) => (
  <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
);

/** Switches between the inbox and the project folders. */
export function InboxProjectsSwitch() {
  const gt = useGT();
  const byProject = useClientSettings((settings) => settings.boringSidebarEnabled);
  return (
    <div
      role="group"
      aria-label={gt`Sidebar view`}
      className="mt-1.5 grid grid-cols-2 rounded-md bg-foreground/6 p-0.5 text-xs"
    >
      {[
        { label: gt({ context: "sidebar view" })`Inbox`, projects: false },
        { label: gt({ context: "sidebar view" })`Projects`, projects: true },
      ].map(({ label, projects }) => (
        <button
          key={label}
          type="button"
          aria-pressed={byProject === projects}
          onClick={() => void updateClientSettings({ boringSidebarEnabled: projects })}
          className="h-6 cursor-pointer rounded-sm text-sidebar-muted-foreground outline-none transition-colors hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-foreground/12 aria-pressed:font-medium aria-pressed:text-sidebar-foreground"
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Name and color of the other machines' cloud. Absent when there are none. */
export function MachineCloudsMenu({
  machines,
  colors,
}: {
  readonly machines: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly colors: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const m = useMessages();
  const [names, setNames] = useMachineNames();
  const [chosen, setChosen] = useChosenMachineColors();
  if (machines.length === 0) return null;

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
          <CloudIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{gt`Machine clouds`}</span>
          <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </MenuTrigger>
      </div>
      <MenuPopup side="right" align="end">
        <MenuCheckboxItem checked={names} onCheckedChange={(checked) => setNames(checked)}>
          {gt`Machine names`}
        </MenuCheckboxItem>
        <MenuGroup>
          <MenuGroupLabel>{gt`Cloud color`}</MenuGroupLabel>
          {machines.map(({ id, name }) => (
            <MenuSub key={id}>
              <MenuSubTrigger>
                <Dot color={colors.get(id)} />
                {name}
              </MenuSubTrigger>
              <MenuSubPopup>
                <MenuRadioGroup
                  value={colors.get(id)}
                  onValueChange={(value: string) => setChosen({ ...chosen, [id]: value })}
                >
                  {MACHINE_CLOUD_COLORS.map((color) => (
                    <MenuRadioItem key={color.value} value={color.value}>
                      <span className="flex items-center gap-2">
                        <Dot color={color.value} />
                        {m(color.name)}
                      </span>
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuSubPopup>
            </MenuSub>
          ))}
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

export function InboxSectionTitle({
  title,
  count,
  id,
  collapsed,
  onToggle,
}: {
  readonly title: string;
  readonly count: number;
  readonly id: string;
  readonly collapsed: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <li className="mx-0.5 mt-3 mb-0.5 list-none first:mt-0">
      <CollapsibleSectionHeader
        dense
        data-sidebar-row={`shelf:${id}`}
        expanded={!collapsed}
        onClick={onToggle}
        accessory={<span className="font-normal tabular-nums">{count}</span>}
      >
        {title}
      </CollapsibleSectionHeader>
    </li>
  );
}
