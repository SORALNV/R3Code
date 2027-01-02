import { useGT } from "gt-react";
import {
  ActivityIcon,
  ChartColumnIcon,
  LayersIcon,
  MessagesSquareIcon,
  NetworkIcon,
} from "lucide-react";
import { useOptimistic, useTransition } from "react";
import { cn } from "~/lib/utils";
import { preloadHarnessView } from "./lazyViews";

export type HarnessView = "chat" | "trajectory" | "context" | "stats" | "agents";

export function HarnessTabs({
  view,
  onChange,
}: {
  view: HarnessView;
  onChange: (value: HarnessView) => void;
}) {
  const gt = useGT();
  const [, startTransition] = useTransition();
  // The tab answers at once; the view behind it renders without blocking the page.
  const [shown, setShown] = useOptimistic(view);
  return (
    <div
      role="group"
      aria-label={gt`Thread view`}
      className="flex h-8 shrink-0 gap-1 overflow-x-auto [scrollbar-width:none] border-b border-border px-2 sm:gap-4 sm:px-4 text-xs"
    >
      {(
        [
          [gt`Chat`, MessagesSquareIcon, "chat"],
          [gt`Trajectory`, ActivityIcon, "trajectory"],
          [gt`Context`, LayersIcon, "context"],
          [gt`Stats`, ChartColumnIcon, "stats"],
          [gt`Agents`, NetworkIcon, "agents"],
        ] as const
      ).map(([label, Icon, value]) => {
        const selected = shown === value;
        return (
          <button
            type="button"
            key={value}
            aria-pressed={selected}
            onPointerEnter={() => preloadHarnessView(value)}
            onPointerDown={() => preloadHarnessView(value)}
            onFocus={() => preloadHarnessView(value)}
            onClick={() =>
              startTransition(() => {
                setShown(value);
                onChange(value);
              })
            }
            className={cn(
              "flex shrink-0 items-center gap-1.5 border-b-2 px-1 font-medium",
              selected
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
