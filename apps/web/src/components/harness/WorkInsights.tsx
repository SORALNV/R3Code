import { useStableCallback } from "~/hooks/useStableCallback";
import { missingValue } from "./trajectory";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useLocale, useMessages } from "gt-react";
import { useState, useEffect, useRef } from "react";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { TriangleAlertIcon, ArrowUpRightIcon, Volume2Icon, SquareIcon } from "lucide-react";
import { Button } from "../ui/button";
import { useInsights } from "./insights";
import { Section, compact } from "./parts";
import { Badges, ProvenanceLegend, type Confidence } from "./provenance";
import { ZoomBar } from "./zoom";
import { maskCredentials } from "~/lib/credentialMasking";
import { cn } from "~/lib/utils";

function Briefing({ text }: { text: string }) {
  const gt = useGT();
  const locale = useLocale();
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(false);
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const stop = useStableCallback(() => {
    if (current.current) {
      current.current = null;
      window.speechSynthesis.cancel();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Stop the active speech synthesis utterance when leaving Stats.
  useEffect(() => stop, [stop]);
  const toggle = () => {
    setError(false);
    if (playing) {
      stop();
      setPlaying(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = locale;
    const finish = (failed: boolean) => {
      if (current.current !== utterance) return;
      current.current = null;
      setPlaying(false);
      setError(failed);
    };
    utterance.onend = () => finish(false);
    utterance.onerror = () => finish(true);
    current.current = utterance;
    setPlaying(true);
    window.speechSynthesis.speak(utterance);
  };
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border px-3 py-2.5">
      <p className="flex-1 leading-relaxed">
        {text}
        {error && <span className="block text-error">{gt`Read aloud unavailable`}</span>}
      </p>
      {typeof window !== "undefined" && window.speechSynthesis && (
        <Button variant="outline" size="compact" onClick={toggle}>
          {playing ? <SquareIcon /> : <Volume2Icon />}
          {playing ? gt`Stop` : gt`Read aloud`}
        </Button>
      )}
    </div>
  );
}

export function WorkInsights({
  thread,
  openEvent,
  partial,
}: {
  thread: ScopedThreadRef;
  openEvent: (id: string) => void;
  partial: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const {
    phases,
    warnings,
    checks,
    files,
    tools,
    failures,
    retries,
    retryMs,
    retryTokens,
    lastEdit,
  } = useInsights(thread);
  const [all, setAll] = useState(false);
  const [history, setHistory] = useState(false);
  const groups = new Map<
    string,
    { label: string; color: string; count: number; ms: number; timed: number; id: string }
  >();
  for (const entry of phases) {
    const group = groups.get(entry.phase) ?? {
      label: entry.label,
      color: entry.color,
      count: 0,
      ms: 0,
      timed: 0,
      id: entry.itemId,
    };
    group.count++;
    if (entry.duration !== null) {
      group.ms += entry.duration;
      group.timed++;
    }
    groups.set(entry.phase, group);
  }
  const summary = [...groups.values()];
  const labels = {
    test: gt`Tests`,
    build: gt`Build`,
    types: gt`Type check`,
    browser: gt`Browser tests`,
    lint: gt`Lint`,
    check: gt`Checks`,
  };
  const status = {
    passed: gt`Passed`,
    failed: gt`Failed`,
    unknown: gt`Unknown`,
    running: gt`Running`,
  };
  const latest = [...new Map(checks.map((c) => [c.kind, c])).values()];
  const passed = latest.filter((c) => c.current && c.status === "passed").length;
  const count = warnings.length;
  const verification = latest.some((c) => c.current)
    ? gt`Latest checks passed by category: ${passed}.`
    : gt`No current checks observed.`;
  const text =
    gt`Files changed: ${files}. Tool calls: ${tools}. Failures: ${failures}. Warnings: ${count}.` +
    " " +
    verification;
  const duration = (ms: number | null) =>
    ms === null ? missingValue : ms === 0 ? "0s" : formatDuration(ms, m);
  if (!phases.length && !warnings.length) return null;
  const measured: Confidence[] = ["measured", ...(partial ? (["partial"] as const) : [])];
  return (
    <div className="space-y-5">
      <ProvenanceLegend
        kinds={["measured", "estimated", ...(partial ? (["partial"] as const) : [])]}
      />
      <Briefing text={partial ? gt`Loaded history only.` + " " + text : text} />
      {!!(count || retries) && (
        <Section
          title={gt`Warnings` + " · " + count}
          badge={<Badges kinds={measured} />}
          action={
            count > 4 ? (
              <Button size="compact" variant="ghost-muted" onClick={() => setAll(!all)}>
                {all ? gt`Show less` : gt`Show all`}
              </Button>
            ) : null
          }
        >
          <div className="max-h-64 divide-y divide-border overflow-y-auto">
            {(all ? warnings : warnings.slice(-4)).toReversed().map((w) => (
              <button
                key={w.itemId + w.kind}
                type="button"
                className="flex w-full items-center gap-2 py-2 text-left hover:bg-muted"
                onClick={() => openEvent(w.itemId)}
              >
                <TriangleAlertIcon className="size-3.5 shrink-0 text-warning" />
                <span className="flex-1">{maskCredentials(w.message)}</span>
                <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
              </button>
            ))}
          </div>
          {!!retries && (
            <p className="text-muted-foreground">
              {gt`Command retries`} · {retries} · {duration(retryMs)} · ≈{compact(retryTokens)} tok
            </p>
          )}
        </Section>
      )}
      <Section
        title={gt`Verification`}
        badge={<Badges kinds={measured} />}
        action={
          checks.length > latest.length ? (
            <Button size="compact" variant="ghost-muted" onClick={() => setHistory(!history)}>
              {history ? gt`Latest` : gt`Show history`}
            </Button>
          ) : null
        }
      >
        {lastEdit && (
          <button
            type="button"
            onClick={() => openEvent(lastEdit.id)}
            className="text-muted-foreground hover:text-foreground"
          >
            {gt`Last edit`} ·{" "}
            {lastEdit.end === undefined ? missingValue : new Date(lastEdit.end).toLocaleString()} ↗
          </button>
        )}
        {checks.length ? (
          <div className="max-h-60 overflow-auto">
            {(history ? checks : latest).toReversed().map((c) => (
              <button
                key={c.itemId}
                type="button"
                className="flex w-full items-center gap-3 py-1.5 text-left hover:bg-muted"
                onClick={() => openEvent(c.itemId)}
              >
                <span className="w-20 shrink-0">{labels[c.kind]}</span>
                <code className="flex-1 truncate">{maskCredentials(c.command)}</code>
                <span className="text-muted-foreground">{duration(c.duration)}</span>
                <span
                  className={cn(
                    !c.current
                      ? "text-muted-foreground"
                      : c.status === "passed"
                        ? "text-success"
                        : c.status === "failed"
                          ? "text-error"
                          : "text-muted-foreground",
                  )}
                >
                  {!c.current && gt`Before edit` + " · "}
                  {status[c.status]}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground">{verification}</p>
        )}
        <p className="text-2xs text-muted-foreground">{gt`Only recognized commands are shown. Passed means exit code 0, not full test coverage.`}</p>
      </Section>
      {!!summary.length && (
        <Section
          title={gt`Work phases · Est.`}
          badge={<Badges kinds={["estimated", ...(partial ? (["partial"] as const) : [])]} />}
        >
          <ZoomBar className="gap-0.5">
            {summary.map((g) => (
              <span key={g.label} className={g.color} style={{ flex: g.count }} />
            ))}
          </ZoomBar>
          <div className="grid grid-cols-1 gap-x-5 sm:grid-cols-2">
            {summary.map((g) => (
              <button
                type="button"
                key={g.label}
                className="flex items-center gap-2 py-1 hover:bg-muted"
                onClick={() => openEvent(g.id)}
              >
                <span className={cn("size-2 rounded-sm", g.color)} />
                <span className="flex-1 text-left">{g.label}</span>
                <span>
                  {g.count} · {Math.round((100 * g.count) / phases.length)}%
                </span>
                <span className="w-16 text-right text-muted-foreground">
                  {duration(g.timed ? g.ms : null)}
                </span>
              </button>
            ))}
          </div>
          <p className="text-2xs text-muted-foreground">{gt`Shares count observed steps. Durations sum available timings, including overlapping calls.`}</p>
        </Section>
      )}
    </div>
  );
}

export function WarningButton({
  thread,
  onClick,
}: {
  thread: ScopedThreadRef;
  onClick: () => void;
}) {
  const gt = useGT();
  const { warnings } = useInsights(thread);
  return warnings.length ? (
    <button
      type="button"
      aria-label={gt`Warnings` + " · " + warnings.length}
      className="flex items-center gap-1 text-warning hover:text-foreground"
      onClick={onClick}
    >
      <TriangleAlertIcon className="size-3.5" />
      {warnings.length}
    </button>
  ) : null;
}
