import { useAtomValue } from "@effect/atom-react";
import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { useStudioStatus } from "../harness/studioData";
import { r3 } from "./runtime";
import { useState } from "react";

// Read a previously completed environment discovery only. Never probe an unverified
// hostname, repeat authentication or route a request around T3 Connect.
function lastDiscoveryMs(base?: string) {
  if (!base || !URL.canParse(base) || !performance.getEntriesByName) return null;
  const url = new URL("/.well-known/t3/environment", base);
  const entry = performance.getEntriesByName(url.href, "resource").at(-1);
  return entry && entry.duration > 0 ? Math.round(entry.duration) : null;
}

export function ConnectionDetails({
  environmentId,
  label,
  base,
}: {
  environmentId: EnvironmentId;
  label?: string | undefined;
  base?: string | undefined;
}) {
  const gt = useGT();
  const { status } = useStudioStatus(environmentId);
  const account = useAtomValue(managedRelaySessionAtom);
  const [elapsed] = useState(() => lastDiscoveryMs(base));
  const studio = {
    disabled: gt`Off`,
    invalid: gt`Invalid address`,
    "t3-connect": gt`Unavailable over T3 Connect`,
    unavailable: gt`Unavailable for this host`,
    checking: gt`Checking Studio…`,
    reachable: status.version
      ? gt`Reachable · Studio ${{ version: status.version }}`
      : gt`Reachable · version unknown`,
    unreachable: gt`Unreachable`,
  };
  return (
    <>
      {label && (
        <>
          <dt className="text-muted-foreground">{gt`Environment`}</dt>
          <dd className="break-words">{label}</dd>
        </>
      )}
      {r3?.version && (
        <>
          <dt className="text-muted-foreground">{gt`R3Code`}</dt>
          <dd>{r3.version}</dd>
        </>
      )}
      <dt className="text-muted-foreground">{gt`T3 Connect`}</dt>
      <dd>{account ? gt`Signed in` : gt`No active session`}</dd>
      <dt className="text-muted-foreground">{gt`Studio`}</dt>
      <dd>{studio[status.state]}</dd>
      {elapsed !== null && (
        <>
          <dt className="text-muted-foreground">{gt`Last discovery`}</dt>
          <dd>{gt`${{ ms: elapsed }} ms`}</dd>
        </>
      )}
    </>
  );
}
