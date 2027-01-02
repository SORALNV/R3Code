import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadHistory } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import type { indexTrajectory } from "./trajectory";

export function HistoryButton({
  thread,
  anchors,
}: {
  thread: ScopedThreadRef;
  anchors: ReturnType<typeof indexTrajectory>["deferred"];
}) {
  const gt = useGT();
  const history = useThreadHistory(thread);
  const load = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastRequest = useRef<string | null>(null);
  const anchor = anchors[0];
  const gap = history.gaps?.[0];
  const request = anchor
    ? JSON.stringify(["work", anchor.id, anchor.cursor])
    : gap
      ? JSON.stringify(["gap", gap.seamItemId, gap.cursor])
      : history.hasMoreHistory && history.historyCursor
        ? "start:" + history.historyCursor
        : null;
  const fetchMore = useStableCallback(async () => {
    if (!request || pending || history.loading) return;
    lastRequest.current = request;
    setPending(true);
    setFailed(false);
    try {
      const target = anchor
        ? { workAnchorId: anchor.id }
        : gap
          ? { gapSeamItemId: gap.seamItemId }
          : { throughStart: true };
      const result = await load({
        environmentId: thread.environmentId,
        input: { threadId: thread.threadId, ...target },
      });
      if (result._tag === "Failure" || result.value._tag === "error") setFailed(true);
    } catch {
      setFailed(true);
    }
    setPending(false);
  });

  // Each response can reveal another gap or deferred turn. Wait for a new cursor
  // before continuing so a stale page cannot trigger an endless retry loop.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load older pages only while the history view is mounted.
  useEffect(() => {
    if (!request || pending || history.loading || history.error || failed) return;
    if (lastRequest.current !== request) void fetchMore();
  }, [request, pending, history.loading, history.error, failed, fetchMore]);

  if (!request) return null;
  return (
    <Button
      size="compact"
      variant="outline"
      disabled={pending || history.loading}
      onClick={() => void fetchMore()}
    >
      {pending || history.loading
        ? gt`Loading…`
        : failed || history.error
          ? gt`Retry history`
          : gt`Load more history`}
    </Button>
  );
}
