import type { EnvironmentConnectionPresentation } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { T, useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";

import { useEnvironment, useRelayEnvironmentDiscovery } from "~/state/environments";
import { usePreparedConnection } from "~/state/session";
import { Badge } from "../ui/badge";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import {
  connectionBadgeDetails,
  type ConnectionBadgeDetailsInput,
  type ConnectionCompatibility,
} from "./connectionBadgeDetails";
import {
  activeConnectionRoute,
  summarizeConnectionRoute,
  type ConnectionRouteBadgeKind,
  type ConnectionRouteSummary,
} from "./connectionRouteSummary";
import { ConnectionDetails } from "./ConnectionDetails";
import { r3 } from "./runtime";

type GT = ReturnType<typeof useGT>;

function routeLabel(kind: ConnectionRouteBadgeKind, gt: GT): string {
  switch (kind) {
    case "t3-connect":
      return gt`T3 Connect`;
    case "direct-tls":
      return gt`Direct TLS`;
    case "tailnet-hostname":
      return gt`Tailnet hostname`;
    case "local":
      return gt`Local`;
    case "lan":
      return gt`LAN`;
    case "unencrypted":
      return gt`Unencrypted`;
    case "unknown":
      return gt`Unknown`;
  }
}

function connectionStateLabel(
  connection: EnvironmentConnectionPresentation | null,
  gt: GT,
): string {
  if (connection === null) return gt`Unknown`;
  if (connection.awaitingApproval) return gt`Waiting for approval`;
  switch (connection.phase) {
    case "available":
    case "offline":
      return gt`Disconnected`;
    case "connecting":
      return gt`Connecting...`;
    case "reconnecting":
      return gt`Reconnecting...`;
    case "connected":
      return gt`Connected`;
    case "error":
      return gt`Connection failed`;
    case "unsupported":
      return gt`Client not supported`;
  }
}

function compatibilityLabel(compatibility: ConnectionCompatibility, gt: GT): string {
  switch (compatibility) {
    case "compatible":
      return gt`Compatible`;
    case "incompatible":
      return gt`Incompatible`;
    case "unknown":
      return gt`Unknown`;
  }
}

function formatLastSync(lastSyncAt: number | null): string | null {
  if (lastSyncAt === null) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(lastSyncAt));
}

export function ConnectionRouteBadgeView({
  summary,
  connection,
  details,
  children,
}: {
  readonly children?: React.ReactNode;
  readonly summary: ConnectionRouteSummary;
  readonly connection: EnvironmentConnectionPresentation | null;
  readonly details?: ConnectionBadgeDetailsInput | undefined;
}) {
  const gt = useGT();
  const route = routeLabel(summary.kind, gt);
  const state = connectionStateLabel(connection, gt);
  const resolved = connectionBadgeDetails({ phase: connection?.phase, ...details });
  const compatibility = compatibilityLabel(resolved.compatibility, gt);
  const lastSync = formatLastSync(resolved.lastSyncAt);
  const triggerLabel = summary.insecureRemote
    ? gt`Connection details: ${{ route }}, ${{ state }}, insecure remote connection`
    : gt`Connection details: ${{ route }}, ${{ state }}`;

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={triggerLabel}
            className="shrink-0 rounded-sm outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        <Badge variant={summary.insecureRemote ? "warning" : "secondary"} size="sm">
          <span>{route}</span>
          {summary.insecureRemote ? <TriangleAlertIcon aria-hidden className="size-3" /> : null}
        </Badge>
      </PopoverTrigger>
      <PopoverPopup side="bottom" align="end" width="sm" padding="compact">
        <PopoverTitle>
          <T>Connection</T>
        </PopoverTitle>
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">
            <T>State</T>
          </dt>
          <dd>{state}</dd>
          <dt className="text-muted-foreground">
            <T>Route</T>
          </dt>
          <dd>{route}</dd>
          {summary.host !== null ? (
            <>
              <dt className="text-muted-foreground">
                <T>Host</T>
              </dt>
              <dd className="break-all font-mono">{summary.host}</dd>
            </>
          ) : null}
          {resolved.serverVersion !== null ? (
            <>
              <dt className="text-muted-foreground">
                <T>Version</T>
              </dt>
              <dd className="break-all font-mono">{resolved.serverVersion}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">
            <T>Compatibility</T>
          </dt>
          <dd>{compatibility}</dd>
          {resolved.latencyMs !== null ? (
            <>
              <dt className="text-muted-foreground">
                <T>Latency</T>
              </dt>
              <dd>{gt`${{ ms: Math.round(resolved.latencyMs) }} ms`}</dd>
            </>
          ) : null}
          {lastSync !== null ? (
            <>
              <dt className="text-muted-foreground">
                <T>Last sync</T>
              </dt>
              <dd>{lastSync}</dd>
            </>
          ) : null}
          {children}
        </dl>
        {summary.insecureRemote ? (
          <p
            role="note"
            className="mt-3 flex items-start gap-1.5 border-t border-border/60 pt-2 text-xs text-warning-foreground"
          >
            <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>
              <T>This remote connection uses plain HTTP and is not encrypted.</T>
            </span>
          </p>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}

/**
 * Compact route badge for the R3Code thread header. It reads the live prepared
 * connection when there is one and falls back to the environment's saved route.
 */
export function ConnectionRouteBadge({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const environment = useEnvironment(environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const relayDiscovery = useRelayEnvironmentDiscovery();
  const discoveredDescriptor = Option.getOrNull(
    relayDiscovery.environments.get(environmentId)?.status ?? Option.none(),
  )?.descriptor;
  const descriptor =
    environment?.serverConfig?.environment ?? prepared?.descriptor ?? discoveredDescriptor ?? null;
  const summary = summarizeConnectionRoute(
    activeConnectionRoute({
      entry: environment?.entry ?? null,
      prepared,
    }),
  );
  return (
    <ConnectionRouteBadgeView
      summary={summary}
      connection={environment?.connection ?? null}
      details={{
        descriptor,
        lastSyncAt: environment?.serverConfig?.serverTime ?? null,
      }}
    >
      <ConnectionDetails
        key={environmentId}
        environmentId={environmentId}
        label={environment?.label}
        base={prepared?.httpBaseUrl}
      />
    </ConnectionRouteBadgeView>
  );
}

/** Only shown in the R3Code client; upstream T3 Code keeps its thread header unchanged. */
export function R3CodeConnectionBadge({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  return r3 ? <ConnectionRouteBadge environmentId={environmentId} /> : null;
}
