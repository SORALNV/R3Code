import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react";

import { telemetryFleet } from "~/lib/telemetryFleet";
import { TIER_LABELS } from "~/lib/telemetryFleet.logic";
import { useStudio } from "../harness/studioData";
import { SettingsRow } from "../settings/settingsLayout";
import { useSearchableSetting } from "../settings/settingsSearch";
import { ConnectionRouteBadge } from "./ConnectionBadge";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

function StudioAccess({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const [origin] = useStudio(environmentId);
  if (!origin) return null;
  return (
    <a
      className="text-xs underline underline-offset-2"
      href={origin + "/#access"}
      target="_blank"
      rel="noopener noreferrer"
    >
      {gt`Studio access log`}
    </a>
  );
}

export function SecuritySettings() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const hosts = useAtomValue(telemetryFleet.hostsAtom);
  return (
    <>
      <SettingsRow
        {...setting("telemetry")}
        description={gt`R3Code does not send usage analytics, automatic error reports or connection traces. Local statistics stay available.`}
        control={<span className="text-sm font-medium">{gt`Off`}</span>}
      />
      <SettingsRow
        title={gt`Sensitive data and commands`}
        description={gt`R3Code hides recognized credentials in tool previews and asks you to review commands before importing actions from t3.json. Original records on the host are unchanged.`}
      />
      <SettingsRow
        title={gt`Connections and host telemetry`}
        description={gt`Each host controls its own telemetry. Older hosts may not report their settings.`}
      >
        <ul className="w-full text-xs">
          {hosts.map((host) => (
            <li key={host.environmentId} className="flex flex-wrap items-center gap-2 py-1">
              <span className="min-w-20 flex-1 truncate">{host.label}</span>
              <StudioAccess environmentId={host.environmentId} />
              <ConnectionRouteBadge environmentId={host.environmentId} />
              <span className="text-muted-foreground">
                {host.status ? m(TIER_LABELS[host.status.effectiveTier]) : gt`Unknown`}
              </span>
            </li>
          ))}
        </ul>
      </SettingsRow>
    </>
  );
}
