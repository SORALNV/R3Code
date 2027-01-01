import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";

export const VOICE_ENABLED_STORAGE_KEY = "r3code:voice:enabled";
export const VOICE_KEY_STORAGE_KEY = "r3code:voice:key";
export const DEFAULT_VOICE_KEY = "MetaRight";

export function useVoiceInputEnabled() {
  return useLocalStorage(VOICE_ENABLED_STORAGE_KEY, false, Schema.Boolean);
}

export function useVoiceInputKey() {
  return useLocalStorage(VOICE_KEY_STORAGE_KEY, DEFAULT_VOICE_KEY, Schema.String);
}

export function useVoiceSettings() {
  const [enabled, setEnabled] = useVoiceInputEnabled();
  const [key, setKey] = useVoiceInputKey();
  return { enabled, setEnabled, key, setKey } as const;
}
