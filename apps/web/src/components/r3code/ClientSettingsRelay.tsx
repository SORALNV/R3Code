import { useAtomValue } from "@effect/atom-react";
import type { ClientSettingsPatch } from "@t3tools/contracts/settings";
import { useEffect, useRef } from "react";

import { persistClientSettingsPatch } from "~/hooks/useSettings";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { primaryServerSettingsAtom, serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

/**
 * Applies a client-only settings patch sent by the settings chat through server settings,
 * then clears it. The field is transient: the connected client owns its local settings.
 */
export function ClientSettingsRelay() {
  const pending = useAtomValue(primaryServerSettingsAtom).r3codeClientSettingsPatch;
  const environmentId = usePrimaryEnvironmentId();
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const applied = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Applies a server-relayed client-settings patch to local persistence and clears it.
  useEffect(() => {
    if (!pending || environmentId === null || applied.current === pending.id) return;
    applied.current = pending.id;
    void (async () => {
      try {
        await persistClientSettingsPatch(pending.patch as ClientSettingsPatch);
      } catch (error) {
        console.error("[R3CODE_CLIENT_SETTINGS] apply failed", error);
      } finally {
        await update({
          environmentId,
          input: { r3codeClientSettingsPatch: null },
        });
      }
    })();
  }, [environmentId, pending, update]);

  return null;
}
