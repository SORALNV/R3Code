import {
  orchestrationProtocolCompatibilityError,
  type EnvironmentConnectionPhase,
} from "@t3tools/client-runtime/connection";
import type { ExecutionEnvironmentDescriptor } from "@t3tools/contracts/environment";

export type ConnectionCompatibility = "compatible" | "incompatible" | "unknown";

export interface ConnectionBadgeDetails {
  readonly serverVersion: string | null;
  readonly compatibility: ConnectionCompatibility;
  readonly latencyMs: number | null;
  readonly lastSyncAt: number | null;
}

export interface ConnectionBadgeDetailsInput {
  readonly descriptor?: ExecutionEnvironmentDescriptor | null | undefined;
  readonly serverVersion?: string | null | undefined;
  readonly compatibility?: ConnectionCompatibility | null | undefined;
  readonly phase?: EnvironmentConnectionPhase | undefined;
  readonly latencyMs?: number | null | undefined;
  readonly lastSyncAt?: string | number | null | undefined;
}

function compatibilityFromEvidence(
  descriptor: ExecutionEnvironmentDescriptor | null | undefined,
  phase: EnvironmentConnectionPhase | undefined,
): ConnectionCompatibility {
  if (descriptor) {
    if (orchestrationProtocolCompatibilityError(descriptor) !== null) return "incompatible";
    if (phase === "unsupported") return "incompatible";
    return "compatible";
  }
  return phase === "unsupported" ? "incompatible" : "unknown";
}

export function parseLastSyncAt(value: string | number | null | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function connectionBadgeDetails(input: ConnectionBadgeDetailsInput): ConnectionBadgeDetails {
  const descriptor = input.descriptor ?? null;
  const serverVersion = input.serverVersion?.trim() || descriptor?.serverVersion?.trim() || null;
  const compatibility = input.compatibility ?? compatibilityFromEvidence(descriptor, input.phase);
  const latencyMs =
    typeof input.latencyMs === "number" && Number.isFinite(input.latencyMs) && input.latencyMs >= 0
      ? input.latencyMs
      : null;
  return {
    serverVersion,
    compatibility,
    latencyMs,
    lastSyncAt: parseLastSyncAt(input.lastSyncAt),
  };
}
