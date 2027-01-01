import { T } from "gt-react";
import { ArrowDownIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";

/** Scroll-follow button: stays mounted for the exit fade, round with dots while generating. */
export function ScrollFollowButton({
  visible,
  generating,
  queued,
  bottom,
  summary,
  onScrollToEnd,
}: {
  readonly visible: boolean;
  readonly generating: boolean;
  readonly queued: number;
  readonly bottom: number;
  readonly summary: string | null;
  readonly onScrollToEnd: () => void;
}) {
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  if (!visible && !mounted) return null;
  return (
    <div
      className={visible ? undefined : "r3-scroll-follow-sort"}
      inert={!visible}
      onAnimationEnd={(event) => {
        if (event.animationName === "r3-scroll-follow-sort") setMounted(false);
      }}
    >
      <div
        data-generating={generating ? "" : undefined}
        className="chat-scroll-to-bottom r3-scroll-follow pointer-events-none absolute z-30 flex justify-center py-1.5"
        style={{ bottom }}
      >
        <Button
          data-scroll-to-end="true"
          data-queued={queued > 0 ? queued : undefined}
          onPointerDown={(event) => event.preventDefault()}
          onClick={onScrollToEnd}
          className="pointer-events-auto"
          size="icon-lg"
          variant="glass"
        >
          {generating ? (
            <span aria-hidden className="r3-scroll-follow-points">
              <span />
              <span />
              <span />
            </span>
          ) : (
            <ArrowDownIcon className="size-4.5" strokeWidth={1.75} />
          )}
          {queued > 0 ? (
            <span
              aria-hidden
              className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-foreground px-1 font-medium text-3xs text-background tabular-nums"
            >
              {queued}
            </span>
          ) : null}
          <span className="sr-only">
            <T>Scroll to end</T>
            {summary === null ? null : <> · {summary}</>}
          </span>
        </Button>
      </div>
    </div>
  );
}
