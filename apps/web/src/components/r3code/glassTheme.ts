import type { ThemeColors, ThemeDefinition } from "@t3tools/shared/themePalettes";

import "./glassTheme.css";

export const R3_GLASS_THEME_ID = "r3-glass";

// J3 Glass's warm dark palette mapped onto R3Code's theme roles. These opaque
// values are the browser and reduced-transparency fallback; the shell block in
// glassTheme.css swaps the surfaces for translucent glass over macOS vibrancy.
const R3_GLASS_COLORS: ThemeColors = {
  canvas: "#33312e",
  chrome: "#33312e",
  toolbar: "#33312e",
  toolbarForeground: "#f1efec",
  toolbarBorder: "#474440",
  toolbarControl: "#3e3b37",
  toolbarControlForeground: "#f1efec",
  toolbarControlHover: "#47443f",
  surface: "#3e3b37",
  surfaceRaised: "#47443f",
  surfaceOverlay: "#211f1d",
  text: "#f1efec",
  textMuted: "#d0ccc6",
  border: "#4e4b46",
  input: "#47443f",
  focus: "#68a9ee",
  accent: "#68a9ee",
  accentForeground: "#191919",
  secondary: "#3e3b37",
  secondaryForeground: "#f1efec",
  muted: "#3e3b37",
  mutedForeground: "#d0ccc6",
  placeholder: "#d0ccc6",
  secondaryLabel: "#d0ccc6",
  iconMuted: "#d0ccc6",
  // oxlint-disable-next-line t3code/no-untranslated-copy -- theme color role, not copy
  error: "oklch(0.655108 0.221148 23.473)",
  errorForeground: "oklch(0.702184 0.189226 22.228)",
  errorSurface: "oklch(0.281808 0.046226 17.349)",
  warning: "oklch(0.772406 0.172798 65.367)",
  warningForeground: "oklch(0.829017 0.171221 81.038)",
  warningSurface: "oklch(0.311912 0.044818 76.664)",
  update: "#68a9ee",
  updateForeground: "#191919",
  updateSurface: "#44505e",
  accentSurface: "#47443f",
  accentSurfaceForeground: "#f1efec",
  messageSurface: "#413e3b",
  messageForeground: "#f1efec",
  messageAction: "#f1efec",
  messageActionForeground: "#191919",
  messageActionHover: "#d8d8d8",
  codeBackground: "#272522",
  codeForeground: "#f1efec",
  searchMatchBackground: "oklch(0.433583 0.120597 251.303)",
  searchMatchForeground: "oklch(0.990339 0.008411 325.64)",
  searchMatchActiveBackground: "oklch(0.613703 0.12085 250.729)",
  searchMatchActiveForeground: "oklch(0.222003 0.03479 328.979)",
  sidebar: "#181716",
  sidebarForeground: "#f1efec",
  sidebarMutedForeground: "#d0ccc6",
  sidebarControlSurface: "#262422",
  sidebarRowHover: "#262422",
  sidebarRowActive: "#35322f",
  sidebarRowSelected: "#35322f",
  sidebarBorder: "#2f2c2a",
  terminalBackground: "#272522",
  terminalForeground: "#f1efec",
  terminalCursor: "#68a9ee",
  terminalSelection: "#44505e",
  terminalScrollbar: "oklch(0.433423 0.026709 251.165)",
  terminalScrollbarHover: "oklch(0.513423 0.026709 251.165)",
};

export const R3_GLASS_THEME: ThemeDefinition = {
  id: R3_GLASS_THEME_ID,
  // oxlint-disable-next-line t3code/no-untranslated-copy -- theme names are plain strings, like built-in labels
  label: "R3 Glass",
  appearance: "dark",
  colors: R3_GLASS_COLORS,
};
