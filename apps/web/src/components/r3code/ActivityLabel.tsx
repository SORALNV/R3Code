import { useLayoutEffect, useState, type ReactNode } from "react";

import { useDeadlinePassed } from "../../hooks/useDeadline";
import { followActivity, type DisplayedActivity } from "./activityLabel.logic";

/** Beyond this, the row was gone: what it showed is already in history. */
const RESUME_MS = 100;
const TURN_START_MS = 1_500;

/** The current row is recreated when its nature changes: what it showed must survive. */
let last: { readonly state: DisplayedActivity<ReactNode>; readonly at: number } | null = null;

function resume(): DisplayedActivity<ReactNode> | null {
  return last && Date.now() - last.at < RESUME_MS ? last.state : null;
}

/** The current activity stays readable for a second, then yields to the newest one. */
export function ActivityLabel({
  threadKey,
  scope,
  itemKey,
  thinking = false,
  turnStartedAt = null,
  children,
}: {
  threadKey: string;
  scope: string;
  itemKey: string;
  thinking?: boolean;
  turnStartedAt?: string | null;
  children: ReactNode;
}) {
  const received = { threadKey, scope, key: itemKey, content: children, thinking };
  const [state, setState] = useState<DisplayedActivity<ReactNode>>(() => {
    const atTurnStart =
      turnStartedAt !== null && Date.now() - Date.parse(turnStartedAt) < TURN_START_MS;
    const before = resume();
    const delayPassed = before !== null && Date.now() >= before.until;
    const next = followActivity(before, { ...received, atTurnStart, delayPassed }, Date.now);
    // The old row fades out on its own.
    return { ...next, previous: null };
  });
  const delayPassed = useDeadlinePassed(state.until);
  const shown = followActivity(state, { ...received, atTurnStart: false, delayPassed }, Date.now);
  if (shown !== state) setState(shown);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the shown label over to the row that replaces this one
  useLayoutEffect(() => {
    last = { state: shown, at: Date.now() };
    return () => {
      last = { state: shown, at: Date.now() };
    };
  }, [shown]);

  const { previous } = shown;
  return (
    <div className="relative min-h-7 w-full min-w-0 overflow-clip">
      {previous ? (
        <div
          key={`out:${previous.key}`}
          aria-hidden
          className="r3-activity-sort absolute inset-x-0 top-0 motion-reduce:hidden"
        >
          {previous.content}
        </div>
      ) : null}
      <div key={shown.key} className={previous ? "r3-activity-enter" : undefined}>
        {shown.content}
      </div>
    </div>
  );
}
