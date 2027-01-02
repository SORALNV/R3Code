const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  "MetaLeft",
  "MetaRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
]);

const BAD_KEY_CODES: ReadonlySet<string> = new Set([
  "",
  "Unidentified",
  "Process",
  "Dead",
  "Composition",
  "Compose",
]);

export function isModifierKey(code: string): boolean {
  return MODIFIER_KEYS.has(code);
}

export function isUsableVoiceKey(code: string): boolean {
  return !BAD_KEY_CODES.has(code);
}

export function hasOtherModifier(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  key: string,
): boolean {
  if (key !== "MetaLeft" && key !== "MetaRight" && event.metaKey) return true;
  if (key !== "ControlLeft" && key !== "ControlRight" && event.ctrlKey) return true;
  if (key !== "AltLeft" && key !== "AltRight" && event.altKey) return true;
  if (key !== "ShiftLeft" && key !== "ShiftRight" && event.shiftKey) return true;
  return false;
}

export function capturedVoiceKey(
  event: Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
): string | null {
  const code = event.code;
  if (!isUsableVoiceKey(code) || hasOtherModifier(event, code)) return null;
  return code;
}
