import { useAtomValue } from "@effect/atom-react";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useDeferredValue, useState } from "react";
import { orchestrationEnvironment } from "~/state/orchestration";
import { contextTimeline, needsDetail, turnInputSeries } from "./contextModel";
import { useThreadRecords } from "./records";
import { threadSources } from "./sourceModel";
import { useArchivedOutputs } from "./Studio";
import { useContextBreakdowns } from "./studioData";
import { turnNumbers } from "./turnStats";

const AT_ONCE = 4;
// Outputs come one item per request, so a long history loads in steps the reader can extend.
const STEP = 256;
const PUBLISH_MS = 500;

// Synced items are immutable, so an answer holds for as long as its item is in memory.
const loadedDetails = new WeakMap<Item, Item>();

/** The thread's context over time, fetching the text the synced items left out. */
export function useContextData(thread: ScopedThreadRef, initialLimit = STEP) {
  const { environmentId } = thread;
  const {
    rows,
    history,
    index,
    windowed,
    nodes,
    loadingNodes,
    runs,
    attempts,
    turns,
    speeds: turnRecords,
  } = useThreadRecords(thread, true);
  const [limit, setLimit] = useState(initialLimit);
  // Newest first: the current context is what matters. A row repeated in the timeline
  // (for example an inherited item) is fetched once.
  const unique = new Map<string, (typeof rows)[number]>();
  for (const row of rows.toReversed()) {
    if (needsDetail(row.item) && !unique.has(row.item.id)) unique.set(row.item.id, row);
  }
  const wanted = [...unique.values()];
  const detailsAtom = Atom.make((get) => {
    const details = new Map<string, Item | null>();
    const queue = wanted.slice(0, limit);
    let next = 0;
    let waiting = 0;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const requests = new Set<() => void>();
    const publish = () => {
      clearTimeout(timer);
      timer = undefined;
      get.setSelf(new Map(details));
    };
    const pump = () => {
      while (waiting < AT_ONCE && next < queue.length) {
        const { item, sourceThreadId, sourceItemId } = queue[next++]!;
        const known = loadedDetails.get(item);
        if (known) {
          details.set(item.id, known);
          continue;
        }
        const request = orchestrationEnvironment.turnItem({
          environmentId,
          input: {
            threadId: sourceThreadId,
            itemId: sourceItemId,
            revision: turnItemDetailRevision(item),
          },
        });
        waiting++;
        let stop = () => {};
        let open = true;
        const settle = (result: Atom.Type<typeof request>) => {
          if (!open) return false;
          if (AsyncResult.isSuccess(result)) {
            const full = result.value.item;
            if (full) loadedDetails.set(item, full);
            details.set(item.id, full);
          } else if (AsyncResult.isFailure(result)) details.set(item.id, null);
          else return false;
          open = false;
          requests.delete(stop);
          stop();
          waiting--;
          return true;
        };
        stop = get.registry.subscribe(request, (result) => {
          if (closed || !settle(result)) return;
          pump();
          // Every answer redraws the whole view, so they are shown in batches.
          if (!waiting) publish();
          else timer ??= setTimeout(publish, PUBLISH_MS);
        });
        requests.add(stop);
        // One already answered does not notify.
        settle(get.registry.get(request));
      }
    };
    get.addFinalizer(() => {
      closed = true;
      clearTimeout(timer);
      for (const stop of requests) stop();
      requests.clear();
    });
    pump();
    return new Map(details);
  });
  const details = useDeferredValue(useAtomValue(detailsAtom));
  const archivedOutputs = useArchivedOutputs(thread);
  const running = turns.some((turn) => turn.startedAt && !turn.completedAt);
  const breakdowns = useContextBreakdowns(thread, running);

  const numbers = turnNumbers(turns, runs, attempts, rows);
  const timeline = contextTimeline({
    archivedOutputs,
    breakdowns,
    turns,
    turnNumbers: numbers,
    rows,
    nodes,
    windowed,
    resolve: (item) => details.get(item.id) ?? loadedDetails.get(item) ?? undefined,
  });
  const turnInputs = turnInputSeries({
    turns,
    turnNumbers: numbers,
    rows,
    records: turnRecords,
  });
  const total = wanted.length;
  return {
    ...timeline,
    turnInputs,
    rows,
    sources: threadSources(turns, runs, attempts, rows).byTurn,
    recorded: turnRecords !== null,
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
