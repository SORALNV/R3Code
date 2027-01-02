import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useMediaQuery } from "../../hooks/useMediaQuery";

const SMOOTH_TEXT_ENABLED_STORAGE_KEY = "r3code:smooth-text:enabled";
const SMOOTH_TEXT_ENABLED_DEFAULT = true;
const SmoothTextPreference = Schema.NullOr(Schema.Boolean);

export function useReducedEffects() {
  return useLocalStorage("r3code:reduced-effects", false, Schema.Boolean);
}

export function useSmoothTextEnabled() {
  const [reducedEffects] = useReducedEffects();
  // Reduced motion is the default off state; an explicit stored choice opts back in.
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [stored, setStored] = useLocalStorage(
    SMOOTH_TEXT_ENABLED_STORAGE_KEY,
    null,
    SmoothTextPreference,
  );
  const fallback = reducedMotion ? false : SMOOTH_TEXT_ENABLED_DEFAULT;
  const enabled = stored ?? fallback;
  const setEnabled = (value: boolean | ((val: boolean) => boolean)) => {
    setStored((current) => {
      const resolved = current ?? fallback;
      return typeof value === "function" ? value(resolved) : value;
    });
  };
  return [enabled && !reducedEffects, setEnabled] as const;
}
