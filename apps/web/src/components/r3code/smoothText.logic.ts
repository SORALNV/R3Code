const MIN_INTERVAL_MS = 400;
const MAX_INTERVAL_MS = 1_600;
const FIRST_INTERVAL_MS = 700;
const FINISH_MS = 900;
/** Better to finish slightly late than stop before the next chunk arrives. */
const INTERVAL_MARGIN = 1.2;
const MIN_SPEED = 120;

/** Minimum time between speed updates while streamed chunks arrive faster than the reveal. */
export const SMOOTH_TEXT_THROTTLE_MS = 50;

/** Characters still transparent or partially faded behind the reveal pen. */
export const SMOOTH_TEXT_FADE_CHARS = 24;

/**
 * Characters per second so text received together lasts until the next chunk; a finished reply
 * finishes within FINISH_MS instead of lingering on its last word.
 */
export function smoothTextSpeed(text: {
  readonly remaining: number;
  readonly intervalMs: number | null;
  readonly done: boolean;
}): number {
  const duration = text.done
    ? FINISH_MS
    : text.intervalMs === null
      ? FIRST_INTERVAL_MS
      : Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, text.intervalMs * INTERVAL_MARGIN));
  return Math.max(MIN_SPEED, (text.remaining / duration) * 1_000);
}
