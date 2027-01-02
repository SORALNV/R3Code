import { describe, expect, it } from "vite-plus/test";

import {
  capturedVoiceKey,
  hasOtherModifier,
  isModifierKey,
  isUsableVoiceKey,
} from "./voiceKeyLogic";

const key = (overrides: Partial<KeyboardEvent> = {}) =>
  ({
    code: "",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides,
  }) as Pick<KeyboardEvent, "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;

describe("voice key capture", () => {
  it("accepts a lone key or modifier and rejects combos", () => {
    expect(capturedVoiceKey(key({ code: "KeyA" }))).toBe("KeyA");
    expect(capturedVoiceKey(key({ code: "MetaRight", metaKey: true }))).toBe("MetaRight");
    expect(capturedVoiceKey(key({ code: "KeyA", metaKey: true }))).toBeNull();
    expect(capturedVoiceKey(key({ code: "KeyA", shiftKey: true }))).toBeNull();
    expect(hasOtherModifier(key({ code: "KeyA", ctrlKey: true }), "KeyA")).toBe(true);
    expect(hasOtherModifier(key({ code: "MetaRight", metaKey: true }), "MetaRight")).toBe(false);
  });

  it("rejects unusable keys and recognizes modifiers", () => {
    expect(isUsableVoiceKey("")).toBe(false);
    expect(isUsableVoiceKey("Unidentified")).toBe(false);
    expect(isUsableVoiceKey("Process")).toBe(false);
    expect(isUsableVoiceKey("KeyA")).toBe(true);
    expect(isModifierKey("MetaRight")).toBe(true);
    expect(isModifierKey("KeyA")).toBe(false);
    expect(capturedVoiceKey(key({ code: "Unidentified" }))).toBeNull();
  });
});
