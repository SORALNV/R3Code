import { useAtomValue } from "@effect/atom-react";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { orchestrationEnvironment } from "~/state/orchestration";
import { contextTimeline, needsDetail } from "./contextModel";
import { useThreadRecords } from "./records";
import { useArchivedOutputs } from "./Studio";
import { turnNumbers } from "./turnStats";

const AT_ONCE = 8;
// Outputs come one item per request, so a long history loads in steps the reader can extend.
const STEP = 2_000;

/** The thread's context over time, fetching the text the synced items left out. */
export function useContextData(thread: ScopedThreadRef, initialLimit = STEP) {
  const { rows, history, index, windowed, nodes, loadingNodes, runs, attempts, turns } =
    useThreadRecords(thread, true);
  const [limit, setLimit] = useState(initialLimit);
  // Newest first: the current context is what matters.
  const wanted = rows.filter(({ item }) => needsDetail(item)).toReversed();
  const detailsAtom = Atom.make((get) => {
    const details = new Map<string, Item | null>();
    let waiting = 0;
    for (const row of wanted.slice(0, limit)) {
      const result = get(
        orchestrationEnvironment.turnItem({
          environmentId: thread.environmentId,
          input: {
            threadId: row.sourceThreadId,
            itemId: row.sourceItemId,
            revision: turnItemDetailRevision(row.item),
          },
        }),
      );
      if (AsyncResult.isSuccess(result)) details.set(row.item.id, result.value.item);
      else if (AsyncResult.isFailure(result)) details.set(row.item.id, null);
      // Reading an atom starts its request; stopping here keeps only a few in flight.
      else if (++waiting === AT_ONCE) break;
    }
    return details;
  });
  const details = useAtomValue(detailsAtom);
  const archivedOutputs = useArchivedOutputs(thread);
  const timeline = contextTimeline({
    archivedOutputs,
    turns,
    turnNumbers: turnNumbers(turns, runs, attempts, rows),
    rows,
    nodes,
    windowed,
    resolve: (item) => details.get(item.id) ?? undefined,
  });
  const total = wanted.length;
  return {
    ...timeline,
    rows,
    index,
    history,
    windowed,
    loadingNodes,
    loaded: details.size,
    failed: [...details.values()].some((item) => item === null),
    total,
    requested: Math.min(total, limit),
    loadMore: () => setLimit((value) => value + STEP),
  };
}
