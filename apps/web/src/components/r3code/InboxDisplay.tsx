import * as Schema from "effect/Schema";
import { useGT } from "gt-react";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";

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

export function useInboxView() {
  // The inbox sections shipped as the sidebar default from v0.2.20 to v0.2.23,
  // so an update keeps that format unless the user picks Classic in settings.
  return useLocalStorage("r3code.sidebar.inboxView", true, Schema.Boolean);
}

/** The Labs settings picker for the thread-list format; the folders keep their own setting. */
export function SidebarFormatSwitch() {
  const gt = useGT();
  const [inboxView, setInboxView] = useInboxView();
  return (
    <div
      role="group"
      aria-label={gt`Sidebar view`}
      className="grid grid-cols-2 rounded-md bg-foreground/6 p-0.5 text-xs"
    >
      {[
        {
          label: gt({ context: "sidebar view" })`Classic`,
          pressed: !inboxView,
          onClick: () => setInboxView(false),
        },
        {
          label: gt({ context: "sidebar view" })`Inbox`,
          pressed: inboxView,
          onClick: () => setInboxView(true),
        },
      ].map(({ label, pressed, onClick }) => (
        <button
          key={label}
          type="button"
          aria-pressed={pressed}
          onClick={onClick}
          className="h-6 cursor-pointer rounded-sm text-sidebar-muted-foreground outline-none transition-colors hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-foreground/12 aria-pressed:font-medium aria-pressed:text-sidebar-foreground"
        >
          {label}
        </button>
      ))}
    </div>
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
