import { useSyncExternalStore } from "react";

import { r3 } from "../components/r3code/runtime";
import { isMacPlatform } from "../lib/utils";
import { chooseAudioDestination, readAudioChoice } from "./voiceConsent";

/** The desktop app's bridge, or R3Code's, which runs the same helper. */
export function appleSpeechBridge() {
  return window.desktopBridge?.appleSpeech ?? r3?.appleSpeech;
}

/** The person's languages in order, for resolving the "auto" speech language. */
export function preferredSystemLanguages(): readonly string[] {
  // The packaged desktop app pins `navigator.language` to en-US; R3Code's WebKit does not.
  return window.desktopBridge?.getPreferredSystemLanguages?.() ?? (r3 ? navigator.languages : []);
}

const emptyLocales: readonly string[] = [];
let locales = emptyLocales;
let probe: Promise<void> | undefined;
const listeners = new Set<() => void>();

// Apple Speech exists only on macOS, so other hosts never ask the desktop app for it.
const isMacHost = () => isMacPlatform(navigator.platform);

export function readAppleSpeechLocales() {
  return locales;
}

export function supportsAppleSpeechLocale(available: readonly string[], locale: string) {
  const language = locale.toLowerCase().split("-")[0];
  return available.some((candidate) => candidate.toLowerCase().split("-")[0] === language);
}

export function resolveAppleSpeechLocale(
  available: readonly string[],
  preference: string,
  system: readonly string[],
) {
  if (supportsAppleSpeechLocale(available, preference)) return preference;
  return system.find((locale) => supportsAppleSpeechLocale(available, locale)) ?? system[0];
}

function probeLocales() {
  const bridge = appleSpeechBridge();
  if (!isMacHost() || locales.length > 0 || probe || !bridge) return;
  probe = bridge
    .supportedLocales()
    .then((value) => {
      if (value.length === 0) return;
      locales = value;
      // R3Code dictates on this Mac until the person picks something else or turns it off.
      if (r3 && readAudioChoice() === null) chooseAudioDestination({ kind: "device" });
      window.removeEventListener("focus", probeLocales);
      listeners.forEach((notify) => notify());
    })
    .catch(() => {})
    .finally(() => {
      probe = undefined;
    });
}

function subscribe(listener: () => void) {
  if (listeners.size === 0 && locales.length === 0 && isMacHost())
    window.addEventListener("focus", probeLocales);
  listeners.add(listener);
  probeLocales();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("focus", probeLocales);
  };
}

/** Apple Speech runs only in the desktop app and R3Code, on macOS 26 or later. */
export function useAppleSpeechLocales() {
  return useSyncExternalStore(subscribe, readAppleSpeechLocales, () => emptyLocales);
}
