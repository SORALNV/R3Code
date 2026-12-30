import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { r3 } from "../r3code/runtime";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

function useStudio() {
  return useLocalStorage("r3code.studio.origin", "", Schema.String);
}

function studioOrigin(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.endsWith(".ts.net") && url.port === "8454"
      ? url.origin
      : "";
  } catch {
    return "";
  }
}

export function Studio({ thread }: { thread: ScopedThreadRef | null }) {
  const gt = useGT();
  const [saved, save] = useStudio();
  const [draft, setDraft] = useState(saved);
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
  const [saved] = useStudio();
  const origin = studioOrigin(saved);
  const url =
    r3 && origin
      ? origin +
        "/counts?" +
        new URLSearchParams({ env: thread.environmentId, q: thread.threadId }).toString()
      : "";
  const [snapshot, setSnapshot] = useState<{ url: string; counts: Map<string, number> } | null>(
    null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Optional read-only Studio request, cancelled when the visible thread changes.
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    void fetch(url, {
      headers: { "X-R3-Studio": "1" },
      signal: controller.signal,
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    })
      .then(async (response) => {
        if (!response.ok) return;
        const data: unknown = await response.json();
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
