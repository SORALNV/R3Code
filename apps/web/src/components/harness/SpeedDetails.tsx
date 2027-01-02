import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { r3 } from "../r3code/runtime";
import { Button } from "../ui/button";
import { DataTable, rate, useWait } from "./parts";
import { ProvenanceLegend, type Confidence } from "./provenance";
import type { useThreadStats } from "./records";
import { SourceName, useSourceInfo } from "./sources";
import { missingValue } from "./trajectory";
import { modelStats, type TurnPoint } from "./turnStats";
import type { ThreadUsage } from "./usage";

/** Why some speeds are missing, or null when none are. */
export function SpeedNote({
  series,
  recorded,
  environmentId,
}: {
  series: readonly TurnPoint[];
  recorded: boolean;
  environmentId: ScopedThreadRef["environmentId"];
}) {
  const gt = useGT();
  const info = useSourceInfo(environmentId);
  if (!recorded) {
    return r3 && series.length > 0 ? (
      <p className="text-2xs text-muted-foreground">
        {gt`Output speed needs R3Code Studio on the server's Mac, reached over Tailscale.`}
      </p>
    ) : null;
  }
  const silent = new Set(
    modelStats(series)
      .filter(({ usage }) => usage.calls > 0 && usage.averageWait === null && !usage.averageWriting)
      .map(({ source }) => info(source).provider),
  );
  return silent.size > 0 ? (
    <p className="text-2xs text-muted-foreground">
      {gt`No output speed for ${[...silent].join(", ")}: it does not record when output starts.`}
    </p>
  ) : null;
}

/** Behind the speed in the bar under the chat. */
export function SpeedDetails({
  thread,
  stats,
  onOpenStats,
}: {
  thread: ScopedThreadRef;
  stats: ReturnType<typeof useThreadStats>;
  onOpenStats: () => void;
}) {
  const gt = useGT();
  const wait = useWait();
  const info = useSourceInfo(thread.environmentId);
  const { usage } = stats;
  const series = stats.series();
  const speeds = ({ averageWriting, averageSpeed, estimated }: ThreadUsage) => [
    rate(averageWriting),
    rate(averageSpeed, estimated),
  ];
  const head = [gt`Output speed`, gt`Including waits`] as const;
  const kinds: Confidence[] = [
    ...(usage.input !== null || usage.calls > 0 || usage.latestSpeed !== null
      ? (["measured"] as const)
      : []),
    ...(stats.recorded || usage.calls > 0 ? (["studio"] as const) : []),
    ...(usage.estimated || usage.incomplete ? (["estimated"] as const) : []),
    ...(stats.partialUsage ? (["partial"] as const) : []),
    ...(usage.total === null ? (["missing"] as const) : []),
  ];
  return (
    <div className="space-y-3 text-xs tabular-nums">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <GaugeIcon className="size-4" /> {gt`Speed`}
      </h3>
      <ProvenanceLegend kinds={kinds} />
      <DataTable
        head={["", ...head]}
        rows={[
          {
            key: "latest",
            cells: [
              gt`Latest turn`,
              rate(usage.latestWriting),
              rate(usage.latestSpeed, usage.estimated),
            ],
          },
          { key: "average", cells: [gt`Thread average`, ...speeds(usage)] },
        ]}
      />
      {usage.calls > 0 && (
        <dl className="space-y-1.5">
          {(
            [
              [gt`Wait before output`, wait(usage.averageWait)],
              [gt`Model calls`, usage.calls.toLocaleString()],
              [
                gt`Output per call`,
                usage.callOutput === null
                  ? missingValue
                  : Math.round(usage.callOutput).toLocaleString() + " tok",
              ],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex justify-between gap-8">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {series.length > 0 && (
        <div className="max-h-48 overflow-y-auto pr-3">
          <DataTable
            head={[gt`Model`, ...head]}
            rows={modelStats(series).map((model) => ({
              key: model.key,
              cells: [
                <SourceName
                  key="model"
                  source={model.source}
                  info={info}
                  provider={false}
                  className="max-w-36"
                />,
                ...speeds(model.usage),
              ],
            }))}
          />
        </div>
      )}
      <p className="text-2xs text-muted-foreground">
        {gt`Output speed counts only the time a model was writing. Including waits adds the wait before each reply. Both leave out tools and approvals.`}
      </p>
      <SpeedNote series={series} recorded={stats.recorded} environmentId={thread.environmentId} />
      <Button size="compact" variant="outline" onClick={onOpenStats}>
        {gt`Open Stats`}
      </Button>
    </div>
  );
}
