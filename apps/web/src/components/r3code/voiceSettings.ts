import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";

const VOICE_ENABLED_STORAGE_KEY = "r3code:voice:enabled";
const VOICE_KEY_STORAGE_KEY = "r3code:voice:key";
const DEFAULT_VOICE_KEY = "MetaRight";

function useVoiceInputEnabled() {
  return useLocalStorage(VOICE_ENABLED_STORAGE_KEY, false, Schema.Boolean);
}

function useVoiceInputKey() {
  return useLocalStorage(VOICE_KEY_STORAGE_KEY, DEFAULT_VOICE_KEY, Schema.String);
}

export function useVoiceSettings() {
  const [enabled, setEnabled] = useVoiceInputEnabled();
  const [key, setKey] = useVoiceInputKey();
  return { enabled, setEnabled, key, setKey } as const;
}
