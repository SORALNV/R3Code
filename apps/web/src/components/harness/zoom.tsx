import { useGT } from "gt-react";
import { MaximizeIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";

const ZOOM_STEP = 1.5;
const MAX_ZOOM = 8;

/** Turns shown by default in the Context and Stats charts. */
export const DEFAULT_TURN_WINDOW = 50;

/**
 * Horizontal zoom by buttons, trackpad pinch, or Command/Control + scroll. It only sets `--zoom`
 * on `track`, so a long chart is never re-rendered while pinching.
 */
export function useZoom({
  count,
  step,
  inset = 0,
  startAtEnd = false,
}: {
  count: number;
  /** Narrowest width of one item at zoom 1. */
  step: number;
  /** Horizontal padding of the scroller. */
  inset?: number;
  startAtEnd?: boolean;
}) {
  const view = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const zoom = useRef(1);

  // Keeps the point under `clientX` still; without one, the latest end if it is in view, else the middle.
  const zoomTo = useStableCallback((next: number, clientX?: number) => {
    const scroller = view.current;
    const content = track.current;
    if (!scroller || !content) return;
    const available = scroller.clientWidth - inset;
    const fit = available / Math.max(available, count * step);
    zoom.current = Math.min(MAX_ZOOM, Math.max(fit, next));
    const latest =
      startAtEnd &&
      clientX === undefined &&
      scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 1;
    const bounds = scroller.getBoundingClientRect();
    const x = (clientX ?? bounds.left + bounds.width / 2) - content.getBoundingClientRect().left;
    const ratio = x / content.offsetWidth;
    content.style.setProperty("--zoom", String(zoom.current));
    if (latest) scroller.scrollLeft = scroller.scrollWidth;
    else scroller.scrollLeft += ratio * content.offsetWidth - x;
  });
  const zoomBy = useStableCallback((factor: number, clientX?: number) =>
    zoomTo(zoom.current * factor, clientX),
  );
  const showAll = useStableCallback(() => zoomTo(0));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React's wheel listener is passive, it has no gesture events, and scrolling needs the mounted node.
  useEffect(() => {
    const node = view.current;
    if (!node) return;
    if (startAtEnd) node.scrollLeft = node.scrollWidth;
    // Listen outside the plot during a press, so a fast drag can cross its edge
    // before the first move. Capture only after the threshold to preserve clicks.
    let gesture: AbortController | undefined;
    const stopDrag = () => {
      gesture?.abort();
      gesture = undefined;
      node.removeAttribute("data-panning");
    };
    const startDrag = (event: PointerEvent) => {
      if (
        event.pointerType !== "mouse" ||
        event.button !== 0 ||
        node.scrollWidth <= node.clientWidth
      )
        return;
      if (
        !(event.target instanceof Element) ||
        !track.current?.contains(event.target) ||
        event.target.closest("input, textarea, a, pre, [contenteditable=true]")
      )
        return;

      stopDrag();
      gesture = new AbortController();
      const { signal } = gesture;
      const { pointerId, clientX } = event;
      const left = node.scrollLeft;
      const move = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        if (!(next.buttons & 1)) return stopDrag();
        const delta = next.clientX - clientX;
        if (!node.hasPointerCapture(pointerId)) {
          if (Math.abs(delta) < 5) return;
          node.setPointerCapture(pointerId);
          node.setAttribute("data-panning", "");
        }
        node.scrollLeft = left - delta;
      };
      const release = (next: PointerEvent) => {
        if (next.pointerId === pointerId) stopDrag();
      };
      window.addEventListener("pointermove", move, { signal, capture: true });
      window.addEventListener("pointerup", release, { signal, capture: true });
      window.addEventListener("pointercancel", release, { signal });
      window.addEventListener("blur", stopDrag, { signal });
      node.addEventListener("lostpointercapture", release, { signal });
    };
    node.addEventListener("pointerdown", startDrag);
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = Math.min(50, Math.max(-50, event.deltaY));
      zoomBy(Math.exp(-delta / 100), event.clientX);
    };
    // WebKit, which R3Code runs in, reports a trackpad pinch only as gesture events.
    let scale = 1;
    const onGesture = (event: Event) => {
      event.preventDefault();
      const gesture = event as Event & { scale: number; clientX: number };
      if (event.type === "gesturechange") zoomBy(gesture.scale / scale, gesture.clientX);
      scale = gesture.scale;
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    node.addEventListener("gesturestart", onGesture);
    node.addEventListener("gesturechange", onGesture);
    return () => {
      node.removeEventListener("pointerdown", startDrag);
      stopDrag();
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("gesturestart", onGesture);
      node.removeEventListener("gesturechange", onGesture);
    };
  }, [zoomBy, startAtEnd]);

  return { view, track, zoomBy, showAll };
}

export function ZoomButtons({
  zoomBy,
  showAll,
}: {
  zoomBy: (factor: number) => void;
  showAll: () => void;
}) {
  const gt = useGT();
  return (
    <>
      {(
        [
          [gt`Zoom in`, ZoomInIcon, () => zoomBy(ZOOM_STEP)],
          [gt`Show all`, MaximizeIcon, showAll],
          [gt`Zoom out`, ZoomOutIcon, () => zoomBy(1 / ZOOM_STEP)],
        ] as const
      ).map(([label, Icon, onClick]) => (
        <Button
          key={label}
          size="icon-xs"
          variant="ghost-muted"
          aria-label={label}
          title={label}
          onClick={onClick}
        >
          <Icon />
        </Button>
      ))}
    </>
  );
}

/** Width of a column chart's scrolled content, `step` pixels per column at least. */
export const columnTrack = (count: number, step: number) => ({
  width: `max(100%, calc(max(100%, ${count * step}px) * var(--zoom, 1)))`,
});

/** One column of a chart: it widens with the zoom and shrinks to fit when zoomed out. */
export const columnSize = (step: number) => ({
  minWidth: `min(${step}px, calc(${step}px * var(--zoom, 1)))`,
});

// Each hit target fills its time slot. Cap only the painted bar, or zooming a
// short history scrolls all of its buttons off the left edge into empty space.
export const COLUMN_GAP =
  "items-center *:w-[calc(100%_-_min(2px,20cqw))] *:max-w-[calc(28px*max(1,var(--zoom,1)))]";

// Zooming widens the track, which makes room for more axis labels: the ends and middle, then each halving.
const TICK_SLOTS = 16;
const TICK_TIERS = [
  { every: 8, className: "" },
  { every: 4, className: "hidden @min-[62.5rem]:inline" },
  { every: 2, className: "hidden @min-[100rem]:inline" },
  { every: 1, className: "hidden @min-[200rem]:inline" },
];

/** Which of `count` positions get an axis label inside an `@container` track. */
export function tickLabels(count: number) {
  const labels = new Map<number, string>();
  if (count === 0) return [];
  for (const { every, className } of TICK_TIERS) {
    for (let slot = 0; slot <= TICK_SLOTS; slot += every) {
      const index = Math.round((slot / TICK_SLOTS) * (count - 1));
      if (!labels.has(index)) labels.set(index, className);
    }
  }
  return Array.from(labels, ([index, className]) => ({ index, className }));
}

/** A single proportion bar; pinching widens it until its thin slices can be seen. */
export function ZoomBar({ className, children }: { className: string; children: ReactNode }) {
  const { view, track } = useZoom({ count: 1, step: 0 });
  return (
    <div ref={view} aria-hidden className="overflow-x-auto [scrollbar-width:thin]">
      <div
        ref={track}
        className={cn("flex h-3 overflow-hidden rounded", className)}
        style={{ width: "calc(100% * var(--zoom, 1))" }}
      >
        {children}
      </div>
    </div>
  );
}
