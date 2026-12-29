import { T, useGT } from "gt-react";
import { FileUpIcon, XIcon } from "lucide-react";
import * as Schema from "effect/Schema";
import { useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { redactField } from "./harnessExport";
import {
  DATASET_LIMITS,
  DatasetImportError,
  parseDataset,
  summarizeDataset,
  summarizeSession,
  type ImportedDataset,
  type ImportMessage,
} from "./datasetImport";

const isImportError = Schema.is(DatasetImportError);
const PREVIEW_MESSAGES = 60;
const PREVIEW_CHARS = 600;
const SESSION_LIST_LIMIT = DATASET_LIMITS.sessions;

type Loaded = { dataset: ImportedDataset; selected: number } | { error: string } | null;

function Tile({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border bg-card px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-semibold tabular-nums">{value.toLocaleString()}</div>
    </div>
  );
}

function PreviewMessage({ message }: { message: ImportMessage }) {
  const text = redactField(message.text);
  const shown = text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text;
  return (
    <li className="space-y-1 border-b py-2 last:border-b-0">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="font-medium uppercase">{message.role}</span>
        {message.name ? <span className="font-mono">{redactField(message.name)}</span> : null}
        {message.calls?.length ? (
          <span className="font-mono">{redactField(message.calls.join(", "))}</span>
        ) : null}
      </div>
      {shown ? (
        <pre className="whitespace-pre-wrap break-words font-mono text-xs">{shown}</pre>
      ) : null}
    </li>
  );
}

async function loadDataset(file: File): Promise<ImportedDataset> {
  if (file.size > DATASET_LIMITS.fileBytes) {
    throw new DatasetImportError({ message: "This file is larger than 5 MB." });
  }
  return parseDataset(file.name, await file.text(), file.size);
}

export function DatasetPanel() {
  const gt = useGT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const dataset = await loadDataset(file);
      setLoaded({ dataset, selected: 0 });
    } catch (error) {
      setLoaded({
        error: isImportError(error) ? error.message : gt`Could not import this file.`,
      });
    }
    setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  const dataset = loaded && "dataset" in loaded ? loaded.dataset : null;
  const summary = dataset ? summarizeDataset(dataset.sessions) : null;
  const selectedIndex = loaded && "selected" in loaded ? loaded.selected : 0;
  const session = dataset?.sessions[selectedIndex];
  const sessionSummary = session ? summarizeSession(session) : null;

  return (
    <section className="space-y-4" aria-label={gt`Dataset import`}>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="compact"
          variant="outline"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          <FileUpIcon aria-hidden />
          <T>Choose file</T>
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept=".json,.jsonl,.ndjson,application/json"
          className="sr-only"
          aria-label={gt`Dataset file`}
          onChange={(event) => void onFile(event.target.files?.[0])}
        />
        {loaded ? (
          <Button size="compact" variant="ghost" onClick={() => setLoaded(null)}>
            <XIcon aria-hidden />
            <T>Clear</T>
          </Button>
        ) : null}
        <p className="text-xs text-muted-foreground">
          <T>Read in memory only, up to 5 MB. Nothing is uploaded or saved.</T>
        </p>
      </div>

      {loaded && "error" in loaded ? (
        <p role="alert" className="text-sm text-destructive">
          {loaded.error}
        </p>
      ) : null}

      {dataset && summary ? (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Tile label={gt`Sessions`} value={summary.sessions} />
            <Tile label={gt`Messages`} value={summary.messages} />
            <Tile label={gt`User turns`} value={summary.userTurns} />
            <Tile label={gt`Tool calls`} value={summary.toolCalls} />
            <Tile label={gt`Assistant messages`} value={summary.byRole.assistant} />
            <Tile label={gt`Estimated tokens`} value={summary.estimatedTokens} />
            <Tile label={gt`Skipped`} value={dataset.skippedSessions} />
          </div>

          {summary.topTools.length ? (
            <div className="space-y-1">
              <h3 className="text-sm font-medium">
                <T>Most used tools</T>
              </h3>
              <ul className="flex flex-wrap gap-2 text-xs">
                {summary.topTools.map((tool) => (
                  <li key={tool.name} className="rounded-md border px-2 py-1 font-mono">
                    {redactField(tool.name)} · {tool.count.toLocaleString()}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="grid gap-4 md:grid-cols-[minmax(0,16rem)_1fr]">
            <ul className="max-h-96 space-y-1 overflow-auto" aria-label={gt`Sessions`}>
              {dataset.sessions.slice(0, SESSION_LIST_LIMIT).map((item, index) => {
                const info = summarizeSession(item);
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={index === selectedIndex ? "true" : undefined}
                      onClick={() =>
                        setLoaded((current) =>
                          current && "dataset" in current
                            ? { ...current, selected: index }
                            : current,
                        )
                      }
                      className={cn(
                        "w-full rounded-md border px-2 py-1.5 text-left text-xs hover:bg-accent",
                        index === selectedIndex && "bg-accent",
                      )}
                    >
                      <div className="truncate font-medium">
                        {info.firstUserText
                          ? redactField(info.firstUserText)
                          : redactField(item.id)}
                      </div>
                      <div className="text-muted-foreground">
                        {item.format} · {gt`${{ messages: info.messages }} messages`} ·{" "}
                        {gt`${{ tools: info.toolCalls }} tool calls`}
                        {item.truncated ? <span> · {gt`truncated`}</span> : null}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>

            {session && sessionSummary ? (
              <div className="min-w-0 space-y-2">
                <p className="text-xs text-muted-foreground">
                  {gt`Showing the first ${{ shown: Math.min(PREVIEW_MESSAGES, session.messages.length) }} of ${{ total: session.messages.length }} messages`}
                </p>
                <ol className="max-h-96 overflow-auto pr-2">
                  {session.messages.slice(0, PREVIEW_MESSAGES).map((message) => (
                    <PreviewMessage key={message.seq} message={message} />
                  ))}
                </ol>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
