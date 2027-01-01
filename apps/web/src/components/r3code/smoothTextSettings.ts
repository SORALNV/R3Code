import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";

export const SMOOTH_TEXT_ENABLED_STORAGE_KEY = "r3code:smooth-text:enabled";
export const SMOOTH_TEXT_ENABLED_DEFAULT = true;

export function useSmoothTextEnabled() {
  return useLocalStorage(
    SMOOTH_TEXT_ENABLED_STORAGE_KEY,
    SMOOTH_TEXT_ENABLED_DEFAULT,
    Schema.Boolean,
  );
}
