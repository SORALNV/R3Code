import type { ThemeColors, ThemeDefinition } from "@t3tools/shared/themePalettes";

import "./graphiteTheme.css";

export const R3_GRAPHITE_THEME_ID = "r3-graphite";

// J3's opaque dark palette mapped onto R3Code's theme roles. Roles J3 does not set
// use the vivid palette derived from its canvas and accent seeds, matching what the
// J3 app rendered for its published theme.
const R3_GRAPHITE_COLORS: ThemeColors = {
  canvas: "#191919",
  chrome: "#191919",
  toolbar: "#191919",
  toolbarForeground: "#efefef",
  toolbarBorder: "#363636",
  toolbarControl: "#252425",
  toolbarControlForeground: "#efefef",
  toolbarControlHover: "#313131",
  surface: "#252425",
  surfaceRaised: "#313131",
  surfaceOverlay: "#2a2a2a",
  text: "#efefef",
  textMuted: "#9f9f9f",
  border: "#363636",
  input: "#313131",
  focus: "#68a9ee",
  accent: "#68a9ee",
  accentForeground: "#191919",
  secondary: "#252425",
  secondaryForeground: "#efefef",
  muted: "#252425",
  mutedForeground: "#9f9f9f",
  placeholder: "#9f9f9f",
  secondaryLabel: "#9f9f9f",
  iconMuted: "#9f9f9f",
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
  accentSurface: "#313131",
  accentSurfaceForeground: "#efefef",
  messageSurface: "#252425",
  messageForeground: "#efefef",
  messageAction: "#efefef",
  messageActionForeground: "#191919",
  messageActionHover: "#d8d8d8",
  codeBackground: "#252425",
  codeForeground: "#efefef",
  searchMatchBackground: "oklch(0.433583 0.120597 251.303)",
  searchMatchForeground: "oklch(0.990339 0.008411 325.64)",
  searchMatchActiveBackground: "oklch(0.613703 0.12085 250.729)",
  searchMatchActiveForeground: "oklch(0.222003 0.03479 328.979)",
  sidebar: "#202121",
  sidebarForeground: "#efefef",
  sidebarMutedForeground: "#9f9f9f",
  sidebarControlSurface: "#252425",
  sidebarRowHover: "#313131",
  sidebarRowActive: "#434343",
  sidebarRowSelected: "#434343",
  sidebarBorder: "#363636",
  terminalBackground: "#191919",
  terminalForeground: "#efefef",
  terminalCursor: "#68a9ee",
  terminalSelection: "#44505e",
  terminalScrollbar: "oklch(0.433423 0.026709 251.165)",
  terminalScrollbarHover: "oklch(0.513423 0.026709 251.165)",
};

export const R3_GRAPHITE_THEME: ThemeDefinition = {
  id: R3_GRAPHITE_THEME_ID,
  // oxlint-disable-next-line t3code/no-untranslated-copy -- theme names are plain strings, like built-in labels
  label: "R3 Graphite",
  appearance: "dark",
  colors: R3_GRAPHITE_COLORS,
};

export const R3_CUSTOM_THEMES: ReadonlyArray<ThemeDefinition> = [R3_GRAPHITE_THEME];
