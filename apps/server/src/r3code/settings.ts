import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  ClientSettingsSchema,
  DEFAULT_CLIENT_SETTINGS,
  ServerSettings,
  ServerSettingsPatch,
} from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as Settings from "../serverSettings.ts";
import { SECRET_REDACTED } from "../settingsSecrets.ts";

const encodeSettings = Schema.encodeUnknownEffect(ServerSettings);

export const settingsView = (settings: ServerSettings) =>
  encodeSettings(
    Settings.redactServerSettingsForClient(settings, {
      secretReferences: true,
      httpUsageLimitSources: true,
    }),
  ).pipe(Effect.orDie);

const SETTINGS_GUIDE = `T3/R3Code settings assistant guide:
- Server/R3Code settings: t3_settings_read, then t3_settings_update({ patch }). Patch uses ServerSettingsPatch fields; only include fields to change. Examples: autoResumeLimitedThreads, usageLimitPauseEnabled, usageLimitPauseThresholdPercent, defaultModelSelection, fallbackModelSelection, backgroundActivity, defaultRuntimeMode, sidebarAutoSettleAfterDays, threadGroupsEnabled, workflowsEnabled, enableAgentBrowserAccess, keepAwakeWhileAgentsWork, providerInstances, usageLimitSources, projectSettingsOverrides, sourceControlWritingStyle, reviewGuidesEnabled, pullRequestMergeMethod, mcpServers.
- Provider instances: t3_settings_update({ providerInstance: { operation: "upsert"|"create"|"remove", instanceId, instance? } }) or patch.providerInstances. Prefer providerInstance for one instance; never echo redacted credentials.
- Projects: t3_project_list, t3_project_read, t3_project_update (title, projectIcon, pinned, archived, defaultModelSelection, scripts, trackedFolders, autoPull, defaultThreadEnvMode), t3_project_create, t3_project_delete, t3_project_clone. Archive a project with archived: true; organize with pinned/title/icon/trackedFolders.
- Threads: t3_thread_list, t3_thread_update (rename), t3_thread_organize (archive, settle, snooze, pin, mark_unread, unsettle, unsnooze), t3_thread_group (group/ungroup/name/icon).
- MCP servers: t3_mcp_servers_read, t3_mcp_server_update.
- Theme/appearance/sidebar row layout: t3_theme_read, t3_theme_set.
- Secrets: values shown as ${SECRET_REDACTED} are redacted and cannot be written back; omit secret fields or use the dedicated secret/MCP tools. Never print secrets.
- Confirm destructive or irreversible changes (project delete, disabling providers, clearing settings) with the user before calling.
- Client-only settings (notificationMode, appearance/fonts, browser defaults, confirmations, etc.): pass \`clientSettingsPatch\` to t3_settings_update; the connected client applies the patch and clears it. Read clientSettingsKeys from t3_settings_read for the exact keys.`;

const decodeSettingsPatch = Schema.decodeUnknownEffect(ServerSettingsPatch);
const decodeClientSettings = Schema.decodeUnknownEffect(ClientSettingsSchema);
const CLIENT_SETTING_KEYS = new Set(Object.keys(ClientSettingsSchema.fields));

const hasRedactedSecret = (value: unknown): boolean =>
  typeof value === "string"
    ? value === SECRET_REDACTED
    : value !== null && typeof value === "object"
      ? (value as { readonly valueRedacted?: unknown }).valueRedacted === true ||
        Object.values(value).some(hasRedactedSecret)
      : false;

export const readSettings = Effect.fn("R3Code.readSettings")(function* (current: ServerSettings) {
  return {
    settings: yield* settingsView(current),
    guide: SETTINGS_GUIDE,
    clientSettingsKeys: [...CLIENT_SETTING_KEYS],
  };
});

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

export const prepareSettingsUpdate = Effect.fn("R3Code.prepareSettingsUpdate")(function* ({
  patch,
  clientSettingsPatch,
}: {
  readonly patch: Readonly<Record<string, unknown>> | undefined;
  readonly clientSettingsPatch: Readonly<Record<string, unknown>> | undefined;
}) {
  if (
    (patch !== undefined && hasRedactedSecret(patch)) ||
    (clientSettingsPatch !== undefined && hasRedactedSecret(clientSettingsPatch))
  ) {
    return yield* invalid(
      `The settings patch contains a redacted secret (${SECRET_REDACTED}). Omit secret fields; read the value again if needed.`,
    );
  }
  if (clientSettingsPatch !== undefined) {
    const unknown = Object.keys(clientSettingsPatch).filter((key) => !CLIENT_SETTING_KEYS.has(key));
    if (unknown.length > 0) {
      return yield* invalid(`Unknown client setting(s): ${unknown.join(", ")}.`);
    }
    yield* decodeClientSettings({ ...DEFAULT_CLIENT_SETTINGS, ...clientSettingsPatch }).pipe(
      Effect.mapError(
        (error) =>
          new OrchestratorMcpFailure({
            code: "invalid_request",
            message: `Invalid client settings patch: ${error.message}`,
          }),
      ),
      Effect.asVoid,
    );
  }
  const decoded = yield* patch === undefined
    ? Effect.succeed({})
    : decodeSettingsPatch(patch).pipe(
        Effect.mapError(
          (error) =>
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message: `Invalid settings patch: ${error.message}`,
            }),
        ),
      );
  const random = yield* SecureRandom.SecureRandom;
  return {
    ...decoded,
    ...(clientSettingsPatch === undefined
      ? {}
      : {
          r3codeClientSettingsPatch: {
            id: yield* random.uuidV4(),
            patch: clientSettingsPatch,
          },
        }),
  };
});
