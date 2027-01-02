import { lazy, Suspense, type ComponentProps } from "react";
import type { Agents as AgentsType } from "./Agents";
import type { ContextView as ContextViewType } from "./ContextView";
import type { HarnessView } from "./HarnessTabs";
import type { Stats as StatsType } from "./Stats";
import type { Telemetry as TelemetryType } from "./Telemetry";
import type { Trajectory as TrajectoryType } from "./TrajectoryView";

const LazyTrajectory = lazy(async () => ({
  default: (await import("./TrajectoryView")).Trajectory,
}));
const LazyContextView = lazy(async () => ({
  default: (await import("./ContextView")).ContextView,
}));
const LazyStats = lazy(async () => ({ default: (await import("./Stats")).Stats }));
const LazyAgents = lazy(async () => ({ default: (await import("./Agents")).Agents }));
const LazyTelemetry = lazy(async () => ({ default: (await import("./Telemetry")).Telemetry }));

/** Starts loading a view's chunk before it is opened, so switching tabs does not wait for it. */
export function preloadHarnessView(view: HarnessView) {
  switch (view) {
    case "trajectory":
      void import("./TrajectoryView").catch(() => undefined);
      break;
    case "context":
      void import("./ContextView").catch(() => undefined);
      break;
    case "stats":
      void import("./Stats").catch(() => undefined);
      break;
    case "agents":
      void import("./Agents").catch(() => undefined);
      break;
    case "chat":
      break;
  }
}

function ViewFallback() {
  return <div className="min-h-0 min-w-0 flex-1" aria-busy="true" />;
}

export function Trajectory(props: ComponentProps<typeof TrajectoryType>) {
  return (
    <Suspense fallback={<ViewFallback />}>
      <LazyTrajectory {...props} />
    </Suspense>
  );
}

export function ContextView(props: ComponentProps<typeof ContextViewType>) {
  return (
    <Suspense fallback={<ViewFallback />}>
      <LazyContextView {...props} />
    </Suspense>
  );
}

export function Stats(props: ComponentProps<typeof StatsType>) {
  return (
    <Suspense fallback={<ViewFallback />}>
      <LazyStats {...props} />
    </Suspense>
  );
}

export function Agents(props: ComponentProps<typeof AgentsType>) {
  return (
    <Suspense fallback={<ViewFallback />}>
      <LazyAgents {...props} />
    </Suspense>
  );
}

export function Telemetry(props: ComponentProps<typeof TelemetryType>) {
  return (
    <Suspense
      fallback={
        <div
          data-slot="composer-telemetry"
          className="h-7 shrink-0 bg-background"
          aria-busy="true"
        />
      }
    >
      <LazyTelemetry {...props} />
    </Suspense>
  );
}
