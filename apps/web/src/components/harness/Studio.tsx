import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { fetchStudio, studioOrigin, studioUrl, useStudio } from "./studioData";

export function Studio({ thread }: { thread: ScopedThreadRef | null }) {
  const gt = useGT();
  const [saved, save] = useStudio(thread?.environmentId ?? null);
  const [edited, setDraft] = useState<string | null>(null);
  const draft = edited ?? saved;
  const origin = studioOrigin(draft);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="studio-url" className="font-medium">
        {gt`R3Code Studio`}
      </label>
      <Input
        id="studio-url"
        className="min-w-40 flex-1"
        placeholder="https://macstudio.…ts.net:8454"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <Button
        size="compact"
        disabled={(!origin && !!draft) || saved === origin}
        onClick={() => save(origin)}
      >{gt`Save`}</Button>
      {origin && (
        <a
          className="underline"
          target="_blank"
          rel="noopener noreferrer"
          href={origin + "/" + (thread ? "?thread=" + encodeURIComponent(thread.threadId) : "")}
        >
          {gt`Open`} ↗
        </a>
      )}
    </div>
  );
}

export function useArchivedOutputs(thread: ScopedThreadRef) {
  const [origin] = useStudio(thread.environmentId);
  const url = studioUrl(origin, "/counts", thread);
  const [snapshot, setSnapshot] = useState<{ url: string; counts: Map<string, number> } | null>(
    null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Optional read-only Studio request, cancelled when the visible thread changes.
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    void fetchStudio(url, controller.signal)
      .then((data) => {
        if (!data || typeof data !== "object" || controller.signal.aborted) return;
        const counts = new Map<string, number>();
        for (const [id, n] of Object.entries(data))
          if (typeof n === "number" && Number.isSafeInteger(n) && n > 0) counts.set(id, n);
        setSnapshot({ url, counts });
      })
      .catch(() => undefined)
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [url]);
  return snapshot?.url === url ? snapshot.counts : undefined;
}
