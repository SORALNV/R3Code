import {
  connectionRouteId,
  connectionRoutes,
  routeHttpBaseUrl,
  type ConnectionCatalogEntry,
  type ConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import {
  isLocalLoopbackHost,
  isPrivateNetworkHost,
  isSharedAddressSpaceHost,
  isTailnetHost,
  normalizeHostname,
} from "@t3tools/shared/hostClassification";
import * as Option from "effect/Option";

/**
 * How the active route reaches the environment. These describe what the route
 * actually is; they do not claim anything about authentication or end-to-end
 * protection the client cannot verify.
 */
export type ConnectionRouteBadgeKind =
  | "t3-connect"
  | "direct-tls"
  | "tailnet-hostname"
  | "local"
  | "lan"
  | "unencrypted"
  | "unknown";

export interface ConnectionRouteSummary {
  readonly kind: ConnectionRouteBadgeKind;
  /** Hostname only: never userinfo, path, query, fragment, or port. */
  readonly host: string | null;
  /** A remote route that is not HTTPS, so the UI should warn about it. */
  readonly insecureRemote: boolean;
}

const UNKNOWN_ROUTE: ConnectionRouteSummary = {
  kind: "unknown",
  host: null,
  insecureRemote: false,
};

function parseHttpUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function hostnameOnly(url: URL): string | null {
  try {
    const host = normalizeHostname(url.hostname);
    return host.length > 0 ? host : null;
  } catch {
    return null;
  }
}

/**
 * Pick the route that is actually carrying the environment's live connection,
 * falling back to its saved first route when no live connection exists yet.
 */
export function activeConnectionRoute(input: {
  readonly entry: ConnectionCatalogEntry | null;
  readonly prepared: Pick<PreparedConnection, "target" | "httpBaseUrl"> | null;
}): {
  readonly target: ConnectionTarget | null;
  readonly httpBaseUrl: string | null;
  readonly tailscaleNetwork: boolean;
} {
  const routes = input.entry ? connectionRoutes(input.entry) : [];
  const activeRoute = input.prepared
    ? routes.find(
        (route) => connectionRouteId(route.target) === connectionRouteId(input.prepared!.target),
      )
    : routes[0];
  const profile = activeRoute ? Option.getOrNull(activeRoute.profile) : null;
  return {
    target: input.prepared?.target ?? activeRoute?.target ?? null,
    httpBaseUrl:
      input.prepared?.httpBaseUrl ?? (activeRoute ? routeHttpBaseUrl(activeRoute) : null),
    tailscaleNetwork:
      profile?._tag === "BearerConnectionProfile" && profile.network === "tailscale",
  };
}

/**
 * Summarize the route that is actually carrying the environment's live
 * connection (or its saved route when no live connection exists yet).
 */
export function summarizeConnectionRoute(input: {
  readonly target: ConnectionTarget | null | undefined;
  readonly httpBaseUrl: string | null | undefined;
  /** True when the route's profile marks it as a Tailscale network address. */
  readonly tailscaleNetwork?: boolean;
}): ConnectionRouteSummary {
  const { target } = input;
  if (target === null || target === undefined) return UNKNOWN_ROUTE;
  if (target._tag === "RelayConnectionTarget") {
    return { kind: "t3-connect", host: null, insecureRemote: false };
  }
  // An SSH route's HTTP URL is a local forward, not the route the user chose.
  if (target._tag === "SshConnectionTarget") return UNKNOWN_ROUTE;

  const url = parseHttpUrl(input.httpBaseUrl);
  if (url === null) return UNKNOWN_ROUTE;
  const host = hostnameOnly(url);
  if (host === null) return UNKNOWN_ROUTE;

  if (isLocalLoopbackHost(host)) {
    return { kind: "local", host, insecureRemote: false };
  }

  const secure = url.protocol === "https:";
  if (input.tailscaleNetwork === true || isTailnetHost(host)) {
    return { kind: "tailnet-hostname", host, insecureRemote: !secure };
  }
  // Shared address space without a Tailscale marker could be a VPN or a tailnet
  // peer; do not guess which one it is.
  if (isSharedAddressSpaceHost(host)) {
    return { kind: "unknown", host, insecureRemote: !secure };
  }
  if (isPrivateNetworkHost(host) || host.endsWith(".lan")) {
    return { kind: "lan", host, insecureRemote: !secure };
  }
  if (!secure) {
    return { kind: "unencrypted", host, insecureRemote: true };
  }
  return { kind: "direct-tls", host, insecureRemote: false };
}
