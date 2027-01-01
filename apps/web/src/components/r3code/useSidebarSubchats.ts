import * as Schema from "effect/Schema";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useStableCallback } from "../../hooks/useStableCallback";
import { arrangeTree, type Branch } from "../sidebar/subchatTree";

const COLLAPSED_SUBCHATS_KEY = "r3code:subchats:collapsed";
const CollapsedSubchats = Schema.Array(Schema.String);
const NO_COLLAPSED_SUBCHATS: ReadonlyArray<string> = [];

export function deriveSubchatParents(
  orderedKeys: readonly string[],
  threadByKey: ReadonlyMap<string, Pick<EnvironmentThreadShell, "environmentId" | "lineage">>,
): Map<string, string> {
  const ordered = new Set(orderedKeys);
  const parents = new Map<string, string>();
  for (const key of orderedKeys) {
    const thread = threadByKey.get(key);
    if (thread === undefined || !isListedThreadLineage(thread.lineage)) continue;
    const parentThreadId = thread.lineage.parentThreadId;
    if (parentThreadId === null) continue;
    const parentKey = scopedThreadKey(scopeThreadRef(thread.environmentId, parentThreadId));
    if (parentKey !== key && ordered.has(parentKey)) parents.set(key, parentKey);
  }
  return parents;
}

export function useSidebarSubchats(
  orderedKeys: readonly string[],
  threadByKey: ReadonlyMap<string, EnvironmentThreadShell>,
): { rows: ReadonlyMap<string, Branch>; toggle: (key: string) => void } {
  const [collapsed, setCollapsed] = useLocalStorage(
    COLLAPSED_SUBCHATS_KEY,
    NO_COLLAPSED_SUBCHATS,
    CollapsedSubchats,
  );
  const toggle = useStableCallback((key: string) => {
    setCollapsed((before) =>
      before.includes(key) ? before.filter((other) => other !== key) : [...before, key],
    );
  });
  const rows = arrangeTree(
    orderedKeys,
    deriveSubchatParents(orderedKeys, threadByKey),
    new Set(collapsed),
  );
  return { rows, toggle };
}
