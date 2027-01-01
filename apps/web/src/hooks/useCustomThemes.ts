import { useSyncExternalStore } from "react";

import { getAllCustomThemes, subscribeToCustomThemes } from "../themePalette";

const EMPTY_CUSTOM_THEMES: readonly [] = [];

export function useCustomThemes() {
  return useSyncExternalStore(
    subscribeToCustomThemes,
    getAllCustomThemes,
    () => EMPTY_CUSTOM_THEMES,
  );
}
