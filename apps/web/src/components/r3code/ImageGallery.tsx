import { useGT } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

/**
 * Simplified viewer chrome: filename pill above the image (name + position in the series)
 * and round arrows. No bottom name strip, and no background blur.
 */

/** Just above the image: its filename in a pill, its place in the series, and actions at right. */
export function ImageHeader(props: {
  readonly name: string;
  readonly index: number;
  readonly count: number;
  /** False until the image has its final size: the row has not taken its place yet. */
  readonly ready: boolean;
  readonly hidden: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <div
      data-media-chrome=""
      className={cn(
        "absolute bottom-full left-1/2 mb-2 flex w-max min-w-full max-w-[var(--media-width)] -translate-x-1/2 items-center justify-between gap-4",
        // Transparent rather than hidden: a focused button keeps focus from one image to the next.
        !props.ready && "opacity-0",
        props.hidden && "invisible",
      )}
    >
      <p
        dir="auto"
        aria-live="polite"
        aria-atomic="true"
        className="flex min-w-0 items-baseline gap-2 whitespace-nowrap rounded-full bg-black/55 px-3 py-1 text-white/65 text-xs tabular-nums shadow-sm ring-1 ring-white/10 backdrop-blur-none"
      >
        <span className="truncate font-medium text-sm text-white/90">{props.name}</span>
        {props.count > 1 ? gt`${{ position: props.index + 1 }} of ${{ count: props.count }}` : null}
      </p>
      <div className="flex shrink-0 items-center gap-1">{props.children}</div>
    </div>
  );
}

/** Round arrow at the window edge, dimmed at the end of the series. */
export function ImageArrow(props: {
  readonly side: "left" | "right";
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}) {
  const Icon = props.side === "left" ? ChevronLeftIcon : ChevronRightIcon;
  return (
    <button
      type="button"
      data-media-chrome=""
      aria-label={props.label}
      // Disabled for real would lose focus and the keyboard arrows with it.
      aria-disabled={props.disabled}
      onClick={props.onClick}
      className={cn(
        "absolute top-1/2 z-20 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-black/45 text-white/90 outline-none transition-[background-color,opacity] hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-inset aria-disabled:cursor-default aria-disabled:opacity-30",
        props.side === "left" ? "left-0" : "right-0",
      )}
    >
      <Icon aria-hidden="true" className="size-4.5" />
    </button>
  );
}
