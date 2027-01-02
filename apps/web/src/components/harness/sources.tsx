import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import {
  brandProviderInstanceEntries,
  deriveProviderInstanceEntries,
  shouldShowInstanceBadge,
} from "~/providerInstances";
import { useEnvironmentProviders } from "~/state/environments";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { sourceKey, type Source, type SourceSegment } from "./sourceModel";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

type SourceEntries = ReturnType<typeof brandProviderInstanceEntries>;
const sourceCache = new WeakMap<
  object,
  WeakMap<object, { entries: SourceEntries; byId: Map<string, SourceEntries[number]> }>
>();

/** How to name and draw each provider and model of one environment. */
export function useSourceInfo(environmentId: EnvironmentId) {
  const providers = useEnvironmentProviders().get(environmentId) ?? NO_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  let bySettings = sourceCache.get(providers);
  if (!bySettings) {
    bySettings = new WeakMap();
    sourceCache.set(providers, bySettings);
  }
  let cached = bySettings.get(settings);
  if (!cached) {
    const entries = brandProviderInstanceEntries(
      deriveProviderInstanceEntries(providers),
      settings,
    );
    cached = {
      entries,
      byId: new Map<string, (typeof entries)[number]>(
        entries.map((entry) => [entry.instanceId, entry]),
      ),
    };
    bySettings.set(settings, cached);
  }
  const { entries, byId } = cached;
  return (source: Source) => {
    // A removed instance keeps its id, which for a default one is the harness name.
    const entry = byId.get(source.instanceId);
    const driverKind = entry?.driverKind ?? (source.instanceId as ProviderDriverKind);
    const known = entry?.models.find((model) => model.slug === source.model);
    const provider = entry?.displayName ?? source.instanceId;
    const model = known ? getTriggerDisplayModelName(known, driverKind) : source.model;
    return {
      provider,
      model,
      label: provider + " · " + model,
      icon: {
        driverKind,
        displayName: provider,
        accentColor: entry?.accentColor,
        acpRegistryAgentId: entry?.acpRegistryAgentId,
        acpRegistryIconUrl: entry?.acpRegistryIconUrl,
        showBadge: !!entry && shouldShowInstanceBadge(entry, entries),
      },
    };
  };
}

export type SourceInfo = ReturnType<typeof useSourceInfo>;

function SourceIcon({ info }: { info: ReturnType<SourceInfo> }) {
  return (
    <ProviderInstanceIcon
      {...info.icon}
      size="compact"
      badgePlacement="overlap"
      className="z-auto"
      indicatorBackground="var(--background)"
    />
  );
}

/** A provider's logo with its name and model, in running text. */
export function SourceName({
  source,
  info,
  provider = true,
  className,
}: {
  source: Source;
  info: SourceInfo;
  /** False leaves the provider to the logo. */
  provider?: boolean;
  className?: string;
}) {
  const shown = info(source);
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1.5 align-bottom", className)}>
      <SourceIcon info={shown} />
      <span className="truncate">{provider ? shown.label : shown.model}</span>
    </span>
  );
}

/**
 * Pins over a graph: where each provider and model took over, and how long it stayed. It goes
 * inside the zoomed track, so a narrow stretch gains its name as the reader zooms in.
 */
export function SourcePins({
  segments,
  info,
  className,
}: {
  segments: readonly SourceSegment[];
  info: SourceInfo;
  className?: string;
}) {
  return (
    <div className={cn("relative h-5 text-2xs", className)}>
      {segments.map((segment) => {
        const shown = info(segment.source);
        return (
          <Tooltip key={segment.from + sourceKey(segment.source)}>
            <TooltipTrigger
              render={
                <span
                  role="img"
                  aria-label={shown.label}
                  className="@container absolute inset-y-0 overflow-clip border-l-2 border-foreground/45 bg-muted/60"
                  style={{
                    left: segment.start * 100 + "%",
                    width: (segment.end - segment.start) * 100 + "%",
                  }}
                />
              }
            >
              <span className="sticky left-0 hidden h-full w-max max-w-full items-center gap-1 pl-0.5 @min-[1rem]:flex">
                <SourceIcon info={shown} />
                <span className="hidden truncate @min-[5rem]:inline">{shown.model}</span>
              </span>
            </TooltipTrigger>
            <TooltipPopup>{shown.label}</TooltipPopup>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** The logos in a graph's pins, spelled out once each. */
export function SourceKey({
  segments,
  info,
}: {
  segments: readonly SourceSegment[];
  info: SourceInfo;
}) {
  const sources = new Map(segments.map(({ source }) => [sourceKey(source), source]));
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted-foreground">
      {[...sources].map(([key, source]) => (
        <li key={key} className="max-w-full">
          <SourceName source={source} info={info} />
        </li>
      ))}
    </ul>
  );
}
