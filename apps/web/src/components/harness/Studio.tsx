import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  fetchStudio,
  normalizeStudioSetting,
  STUDIO_AUTO,
  studioOrigin,
  studioUrl,
  useStudioStatus,
} from "./studioData";

export function Studio({ thread }: { thread: ScopedThreadRef | null }) {
  const gt = useGT();
  const environmentId = thread?.environmentId ?? null;
  const studio = useStudioStatus(environmentId);
  const { setting, resolved, origin, status, save, refreshHealth, supported } = studio;
  const [edited, setDraft] = useState<string | null>(null);
  const savedValue = setting === STUDIO_AUTO ? origin : setting;
  const draft = edited ?? savedValue;
  const normalized = normalizeStudioSetting(draft);
  const savedNormalized = normalizeStudioSetting(savedValue);
  const dirty =
    normalized === null ? draft.trim() !== savedValue.trim() : normalized !== savedNormalized;
  const openOrigin = normalized === STUDIO_AUTO ? origin : studioOrigin(draft);
  const openHref =
    openOrigin &&
    openOrigin + "/" + (thread ? "?thread=" + encodeURIComponent(thread.threadId) : "");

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
        aria-invalid={normalized === null}
      />
      <Button
        type="button"
        size="compact"
        disabled={normalized === null || !dirty}
        onClick={() => {
          if (normalized === null) return;
          save(normalized);
          setDraft(null);
        }}
      >{gt`Save`}</Button>
      <Button
        type="button"
        size="compact"
        variant={setting === STUDIO_AUTO ? "secondary" : "ghost"}
        disabled={setting === STUDIO_AUTO && !dirty}
        onClick={() => {
          save(STUDIO_AUTO);
          setDraft(null);
        }}
      >{gt`Auto`}</Button>
      <Button
        type="button"
        size="compact"
        variant={setting === "" ? "secondary" : "ghost"}
        disabled={setting === "" && !dirty}
        onClick={() => {
          save("");
          setDraft(null);
        }}
      >{gt`Disable`}</Button>
      {normalized === null ? (
        <span role="alert" className="text-xs text-destructive">
          {gt`Use an HTTPS .ts.net address on port 8454.`}
        </span>
      ) : resolved.state === "disabled" ? (
        <span className="text-xs text-muted-foreground">{gt`Off`}</span>
      ) : resolved.state === "t3-connect" ? (
        <span className="text-xs text-muted-foreground">{gt`Unavailable over T3 Connect`}</span>
      ) : resolved.state === "unavailable" ? (
        <span className="text-xs text-muted-foreground">{gt`Unavailable for this host`}</span>
      ) : supported && status.state === "checking" ? (
        <span className="text-xs text-muted-foreground">{gt`Checking Studio…`}</span>
      ) : supported && status.state === "reachable" ? (
        <span className="text-xs text-muted-foreground">
          {status.version !== null
            ? gt`Reachable · Studio ${{ version: status.version }}`
            : gt`Reachable · version unknown`}
        </span>
      ) : supported && status.state === "unreachable" ? (
        <span className="inline-flex items-center gap-1 text-xs text-destructive">
          {gt`Unreachable`}
          <Button type="button" size="compact" variant="ghost" onClick={refreshHealth}>
            {gt`Retry`}
          </Button>
        </span>
      ) : null}
      {openHref ? (
        <a className="underline" target="_blank" rel="noopener noreferrer" href={openHref}>
          {gt`Open`} ↗
        </a>
      ) : null}
    </div>
  );
}

export function useArchivedOutputs(thread: ScopedThreadRef) {
  const studio = useStudioStatus(thread.environmentId);
  const url =
    studio.status.state === "reachable" ? studioUrl(studio.status.origin, "/counts", thread) : "";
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
