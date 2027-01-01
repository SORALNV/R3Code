export const MIN_DISPLAY_MS = 1_000;
/** Before the next tool or text, "Thinking" would only flicker. */
export const THINKING_DELAY_MS = 1_000;
const EMPTY = "empty";

interface Row<A> {
  readonly key: string;
  readonly content: A | null;
}

export interface DisplayedActivity<A> extends Row<A> {
  readonly threadKey: string;
  readonly scope: string;
  readonly thinking: boolean;
  readonly since: number;
  readonly until: number;
  readonly previous: Row<A> | null;
}

export interface ReceivedActivity<A> extends Row<A> {
  readonly threadKey: string;
  readonly scope: string;
  readonly thinking: boolean;
  readonly atTurnStart: boolean;
  readonly delayPassed: boolean;
}

/**
 * Keeps each label readable for at least one second, then moves to the newest one. Only a tool
 * already passed into history gives up its place sooner: it remains readable just above.
 */
export function followActivity<A>(
  displayed: DisplayedActivity<A> | null,
  received: ReceivedActivity<A>,
  now: () => number,
): DisplayedActivity<A> {
  const { threadKey, scope, key, content, thinking, atTurnStart, delayPassed } = received;
  const show = (previous: Row<A> | null): DisplayedActivity<A> => ({
    threadKey,
    scope,
    key,
    content,
    thinking,
    since: now(),
    until: now() + MIN_DISPLAY_MS,
    previous,
  });
  const wait = (previous: Row<A> | null): DisplayedActivity<A> => ({
    threadKey,
    scope,
    key: EMPTY,
    content: null,
    thinking: true,
    since: now(),
    until: now() + THINKING_DELAY_MS,
    previous,
  });

  if (displayed === null || displayed.threadKey !== threadKey) {
    return thinking && !atTurnStart ? wait(null) : show(null);
  }
  const outgoing = { key: displayed.key, content: displayed.content };
  if (displayed.key === key && (thinking || displayed.scope === scope)) {
    const previous = delayPassed ? null : displayed.previous;
    return displayed.content === content &&
      displayed.previous === previous &&
      displayed.scope === scope
      ? displayed
      : { ...displayed, scope, content, previous };
  }
  if (displayed.key === EMPTY) return thinking && !delayPassed ? displayed : show(outgoing);
  if (!displayed.thinking && displayed.scope !== scope) {
    return thinking ? wait(outgoing) : show(outgoing);
  }
  const second = displayed.since + MIN_DISPLAY_MS;
  const grace = displayed.until > second;
  if (thinking && !displayed.thinking && !grace) {
    return { ...displayed, until: Math.max(second, now()) + THINKING_DELAY_MS };
  }
  if (!thinking && grace) return { ...displayed, until: second };
  return delayPassed ? show(outgoing) : displayed;
}
