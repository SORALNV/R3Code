import { useLayoutEffect, useRef } from "react";

import {
  SMOOTH_TEXT_FADE_CHARS,
  SMOOTH_TEXT_THROTTLE_MS,
  smoothTextSpeed,
} from "./smoothText.logic";
import { useSmoothTextEnabled } from "./smoothTextSettings";
import "./smoothText.css";

const HIGHLIGHT_NAMES = [
  "r3code-smooth-wait",
  "r3code-smooth-fade-1",
  "r3code-smooth-fade-2",
  "r3code-smooth-fade-3",
] as const;
const MARKER = "data-smooth-text";
const SKIPPED_TAGS: ReadonlySet<string> = new Set(["PRE", "CODE", "A"]);
const FADE_BANDS = 3;
const SPEED_SMOOTHING_SECONDS = 0.12;
const MAX_FRAME_SECONDS = 0.1;

type OwnerWindow = Window & typeof globalThis;

interface TextSpan {
  readonly node: Text;
  readonly start: number;
}

interface WindowState {
  readonly view: OwnerWindow;
  readonly registry: HighlightRegistry;
  readonly layers: readonly Highlight[];
  readonly entries: Set<Entry>;
  frame: number;
  lastFrameAt: number;
  readonly onVisibility: () => void;
}

interface Entry {
  readonly element: HTMLElement;
  readonly view: OwnerWindow;
  readonly state: WindowState;
  texts: readonly TextSpan[];
  total: number;
  written: number;
  speed: number;
  targetSpeed: number;
  receivedAt: number | null;
  done: boolean;
  lastText: string;
  lastSpeedAt: number;
  trailingTimer: ReturnType<typeof setTimeout> | undefined;
}

const windowStates = new Map<OwnerWindow, WindowState>();
const entries = new Map<HTMLElement, Entry>();
const seenIds = new Set<string>();
let currentThreadKey: string | null = null;
let settling = false;
let threadEpoch = 0;

function windowHighlights(view: OwnerWindow): HighlightRegistry | null {
  if (typeof Highlight === "undefined" || !("highlights" in view.CSS)) return null;
  return view.CSS.highlights;
}

function readTexts(element: HTMLElement) {
  const texts: TextSpan[] = [];
  const walker = element.ownerDocument.createTreeWalker(
    element,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        return SKIPPED_TAGS.has((node as Element).tagName)
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_SKIP;
      },
    },
  );
  let total = 0;
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node as Text;
    if (text.data.length === 0) continue;
    texts.push({ node: text, start: total });
    total += text.data.length;
  }
  return { texts, total };
}

function point(entry: Entry, position: number): readonly [Text, number] | null {
  const { texts } = entry;
  if (texts.length === 0) return null;
  let low = 0;
  let high = texts.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (texts[middle]!.start <= position) low = middle;
    else high = middle - 1;
  }
  const found = texts[low];
  if (!found?.node.isConnected) return null;
  const offset = Math.max(0, Math.min(found.node.data.length, position - found.start));
  return [found.node, offset];
}

function rangeFor(entry: Entry, from: number, to: number): Range | null {
  const start = point(entry, Math.max(0, from));
  const end = point(entry, Math.min(entry.total, to));
  if (!start || !end) return null;
  const range = entry.element.ownerDocument.createRange();
  range.setStart(start[0], start[1]);
  range.setEnd(end[0], end[1]);
  return range.collapsed ? null : range;
}

function paintEntry(entry: Entry, layers: readonly Highlight[]) {
  const pen = Math.floor(entry.written);
  const step = SMOOTH_TEXT_FADE_CHARS / FADE_BANDS;
  const bounds = [
    [pen, entry.total],
    [pen - step, pen],
    [pen - 2 * step, pen - step],
    [pen - 3 * step, pen - 2 * step],
  ] as const;
  bounds.forEach(([from, to], index) => {
    if (to <= 0 || from >= entry.total) return;
    const range = rangeFor(entry, from, to);
    if (range) layers[index]!.add(range);
  });
}

function clearTrailing(entry: Entry) {
  if (entry.trailingTimer === undefined) return;
  clearTimeout(entry.trailingTimer);
  entry.trailingTimer = undefined;
}

function disposeWindowState(state: WindowState) {
  if (state.frame !== 0) {
    state.view.cancelAnimationFrame(state.frame);
    state.frame = 0;
  }
  for (const name of HIGHLIGHT_NAMES) state.registry.delete(name);
  state.view.document.removeEventListener("visibilitychange", state.onVisibility);
  if (windowStates.get(state.view) === state) windowStates.delete(state.view);
}

function paintWindow(state: WindowState): boolean {
  for (const layer of state.layers) layer.clear();
  let active = false;
  const finished: Entry[] = [];
  for (const entry of state.entries) {
    if (entry.total > 0 && entry.written < entry.total + SMOOTH_TEXT_FADE_CHARS) {
      active = true;
      if (!entry.element.hasAttribute(MARKER)) entry.element.setAttribute(MARKER, "");
      paintEntry(entry, state.layers);
    } else {
      if (entry.element.hasAttribute(MARKER)) entry.element.removeAttribute(MARKER);
      clearTrailing(entry);
      if (entry.done && entry.written >= entry.total + SMOOTH_TEXT_FADE_CHARS) {
        finished.push(entry);
      }
    }
  }
  for (const entry of finished) {
    entries.delete(entry.element);
    state.entries.delete(entry);
  }
  if (active) {
    HIGHLIGHT_NAMES.forEach((name, index) => state.registry.set(name, state.layers[index]!));
  } else {
    for (const name of HIGHLIGHT_NAMES) state.registry.delete(name);
  }
  if (state.entries.size === 0) {
    disposeWindowState(state);
    if (entries.size === 0 && currentThreadKey === null) {
      seenIds.clear();
      settling = false;
    }
  }
  return active;
}

function getWindowState(view: OwnerWindow): WindowState | null {
  const existing = windowStates.get(view);
  if (existing !== undefined) return existing;
  const registry = windowHighlights(view);
  if (registry === null) return null;
  const layers = HIGHLIGHT_NAMES.map(() => new Highlight());
  const state: WindowState = {
    view,
    registry,
    layers,
    entries: new Set(),
    frame: 0,
    lastFrameAt: 0,
    onVisibility: () => {
      if (!view.document.hidden) return;
      for (const entry of state.entries) {
        entry.written = entry.total + SMOOTH_TEXT_FADE_CHARS;
        clearTrailing(entry);
      }
      if (state.frame !== 0) {
        view.cancelAnimationFrame(state.frame);
        state.frame = 0;
      }
      paintWindow(state);
    },
  };
  view.document.addEventListener("visibilitychange", state.onVisibility);
  windowStates.set(view, state);
  return state;
}

function advance(state: WindowState, now: number) {
  state.frame = 0;
  const seconds = Math.min(MAX_FRAME_SECONDS, Math.max(0, now - state.lastFrameAt) / 1_000);
  state.lastFrameAt = now;
  for (const entry of state.entries) {
    if (entry.written >= entry.total + SMOOTH_TEXT_FADE_CHARS) continue;
    entry.speed +=
      (entry.targetSpeed - entry.speed) * (1 - Math.exp(-seconds / SPEED_SMOOTHING_SECONDS));
    entry.written += entry.speed * seconds;
  }
  if (paintWindow(state)) {
    state.frame = state.view.requestAnimationFrame((next) => advance(state, next));
  }
}

function ensureLoop(state: WindowState) {
  if (state.frame !== 0) return;
  state.lastFrameAt = state.view.performance.now();
  state.frame = state.view.requestAnimationFrame((now) => advance(state, now));
}

function applySpeed(entry: Entry, grew: boolean, snap: boolean) {
  entry.trailingTimer = undefined;
  const now = entry.view.performance.now();
  entry.targetSpeed = smoothTextSpeed({
    remaining: Math.max(0, entry.total - entry.written),
    intervalMs: entry.receivedAt === null ? null : now - entry.receivedAt,
    done: entry.done,
  });
  if (snap) entry.speed = entry.targetSpeed;
  if (grew) entry.receivedAt = now;
  entry.lastSpeedAt = now;
}

function syncEntry(entry: Entry, streaming: boolean, text: string) {
  const done = !streaming;
  if (text === entry.lastText && done === entry.done) return;
  entry.lastText = text;
  const { texts, total } = readTexts(entry.element);
  const previousTotal = entry.total;
  const grew = total > previousTotal;
  const doneChanged = done !== entry.done;
  entry.texts = texts;
  entry.total = total;
  entry.done = done;
  if (entry.view.document.hidden) {
    entry.written = total + SMOOTH_TEXT_FADE_CHARS;
    clearTrailing(entry);
    if (entry.state.frame !== 0) {
      entry.view.cancelAnimationFrame(entry.state.frame);
      entry.state.frame = 0;
    }
    paintWindow(entry.state);
    return;
  }
  if (!grew && !doneChanged) {
    if (entry.written < entry.total + SMOOTH_TEXT_FADE_CHARS) {
      paintWindow(entry.state);
      ensureLoop(entry.state);
    }
    return;
  }
  const oldWritten = entry.written;
  const wasActive = oldWritten < previousTotal + SMOOTH_TEXT_FADE_CHARS;
  if (grew) entry.written = Math.min(entry.written, previousTotal);
  const now = entry.view.performance.now();
  if (entry.receivedAt === null) entry.receivedAt = now;
  const snap = !wasActive;
  if (snap || doneChanged || now - entry.lastSpeedAt >= SMOOTH_TEXT_THROTTLE_MS) {
    clearTrailing(entry);
    applySpeed(entry, grew, snap);
  } else if (entry.trailingTimer === undefined) {
    const delay = Math.max(0, SMOOTH_TEXT_THROTTLE_MS - (now - entry.lastSpeedAt));
    entry.trailingTimer = setTimeout(() => {
      entry.trailingTimer = undefined;
      applySpeed(entry, grew, false);
      if (entry.written < entry.total + SMOOTH_TEXT_FADE_CHARS) ensureLoop(entry.state);
    }, delay);
  }
  if (entry.written < entry.total + SMOOTH_TEXT_FADE_CHARS) {
    paintWindow(entry.state);
    ensureLoop(entry.state);
  } else if (entry.state.frame === 0) {
    paintWindow(entry.state);
  }
}

function detachEntry(element: HTMLElement, expected?: Entry) {
  const entry = entries.get(element);
  if (entry === undefined || (expected !== undefined && entry !== expected)) return;
  entries.delete(element);
  const { state } = entry;
  state.entries.delete(entry);
  clearTrailing(entry);
  entry.element.removeAttribute(MARKER);
  paintWindow(state);
}

function resetEntries() {
  for (const entry of entries.values()) detachEntry(entry.element, entry);
}

function noteSmoothTextThread(threadKey: string | null) {
  if (threadKey === currentThreadKey) return;
  threadEpoch += 1;
  resetEntries();
  currentThreadKey = threadKey;
  seenIds.clear();
  settling = true;
  const epoch = threadEpoch;
  queueMicrotask(() => {
    if (threadEpoch === epoch) settling = false;
  });
}

function attachSmoothText(
  element: HTMLElement,
  options: {
    readonly messageId: string | undefined;
    readonly threadKey: string | null;
    readonly streaming: boolean;
  },
): () => void {
  const view = element.ownerDocument.defaultView;
  if (view === null) return () => {};
  detachEntry(element);
  const existing =
    settling ||
    (options.messageId !== undefined && seenIds.has(options.messageId)) ||
    !options.streaming;
  if (options.messageId !== undefined) seenIds.add(options.messageId);
  if (existing) return () => {};
  const state = getWindowState(view);
  if (state === null) return () => {};
  const { texts, total } = readTexts(element);
  const now = view.performance.now();
  const done = !options.streaming;
  const speed = smoothTextSpeed({ remaining: total, intervalMs: null, done });
  const animate = total > 0 && !view.document.hidden;
  const entry: Entry = {
    element,
    view,
    state,
    texts,
    total,
    written: animate ? 0 : total + SMOOTH_TEXT_FADE_CHARS,
    speed,
    targetSpeed: speed,
    receivedAt: now,
    done,
    lastText: "",
    lastSpeedAt: now,
    trailingTimer: undefined,
  };
  entries.set(element, entry);
  state.entries.add(entry);
  if (entry.written < entry.total + SMOOTH_TEXT_FADE_CHARS) {
    paintWindow(state);
    ensureLoop(state);
  }
  return () => detachEntry(element, entry);
}

function syncSmoothText(element: HTMLElement, streaming: boolean, text: string) {
  const entry = entries.get(element);
  if (entry !== undefined) syncEntry(entry, streaming, text);
}

export function SmoothTextThread(props: { readonly threadKey: string | null }) {
  const { threadKey } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the reveal engine with the timeline's current thread key
  useLayoutEffect(() => {
    noteSmoothTextThread(threadKey);
  }, [threadKey]);
  return null;
}

export function SmoothTextReveal(props: {
  readonly targetRef: { readonly current: HTMLElement | null };
  readonly text: string;
  readonly streaming: boolean;
  readonly messageId: string;
  readonly threadKey: string | null;
}) {
  const { targetRef, text, streaming, messageId, threadKey } = props;
  const [enabled] = useSmoothTextEnabled();
  const active = enabled;
  const streamingRef = useRef(streaming);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the latest streaming prop to the attach effect
  useLayoutEffect(() => {
    streamingRef.current = streaming;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches the reveal to the rendered markdown element while mounted
  useLayoutEffect(() => {
    if (!active) return;
    const element = targetRef.current;
    if (element === null) return;
    return attachSmoothText(element, {
      messageId,
      threadKey,
      streaming: streamingRef.current,
    });
  }, [active, messageId, targetRef, threadKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the highlight ranges in step with newly rendered markdown text
  useLayoutEffect(() => {
    if (!active) return;
    const element = targetRef.current;
    if (element === null) return;
    syncSmoothText(element, streaming, text);
  }, [active, streaming, targetRef, text]);
  return null;
}
