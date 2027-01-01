import { ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";

/** Titled, collapsible thread-details section with a short summary while collapsed. */
export function CollapsibleThreadDetailsSection({
  id,
  headingId,
  title,
  summary,
  open,
  onOpenChange,
  dragHandle,
  actions,
  children,
}: {
  readonly id: string;
  readonly headingId: string;
  readonly title: ReactNode;
  readonly summary?: ReactNode;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly dragHandle?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      render={
        <section
          aria-labelledby={headingId}
          data-thread-details-section={id}
          className="group/section relative mx-1.5 mb-1.5 rounded-xl bg-foreground/[0.035] p-1"
        />
      }
    >
      <div className="flex min-h-7 min-w-0 items-center justify-between gap-2 px-2.5">
        {dragHandle}
        <h3 id={headingId} className="min-w-0 flex-1">
          <CollapsibleTrigger className="group/section-toggle flex min-w-0 max-w-full items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
            <span className="min-w-0 truncate text-xs font-medium text-muted-foreground select-none">
              {title}
            </span>
            {!open && summary ? (
              <span className="min-w-0 truncate text-xs font-normal text-muted-foreground/80 select-none">
                {summary}
              </span>
            ) : null}
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
                !open && "-rotate-90",
              )}
            />
          </CollapsibleTrigger>
        </h3>
        {actions ? <div className="flex shrink-0 items-center gap-1">{actions}</div> : null}
      </div>
      <CollapsiblePanel keepMounted>
        <div className="rounded-lg bg-foreground/[0.05] p-0.5 [&_.rounded-lg]:rounded-md">
          {children}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
