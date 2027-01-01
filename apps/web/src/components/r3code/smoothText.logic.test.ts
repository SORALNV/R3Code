import { describe, expect, it } from "vite-plus/test";

import {
  SMOOTH_TEXT_FADE_CHARS,
  SMOOTH_TEXT_THROTTLE_MS,
  smoothTextSpeed,
} from "./smoothText.logic";

describe("smooth text speed", () => {
  it("spreads text received together until the next chunk", () => {
    expect(smoothTextSpeed({ remaining: 600, intervalMs: 1_000, done: false })).toBeCloseTo(500);
  });

  it("bounds very close and very distant chunks", () => {
    expect(smoothTextSpeed({ remaining: 400, intervalMs: 5, done: false })).toBe(1_000);
    expect(smoothTextSpeed({ remaining: 1_600, intervalMs: 60_000, done: false })).toBe(1_000);
  });

  it("finishes a completed reply within a second without lingering on a word", () => {
    expect(smoothTextSpeed({ remaining: 1_800, intervalMs: 3_000, done: true })).toBe(2_000);
    expect(smoothTextSpeed({ remaining: 5, intervalMs: null, done: true })).toBe(120);
  });

  it("uses the first-chunk window before any interval is known", () => {
    expect(smoothTextSpeed({ remaining: 700, intervalMs: null, done: false })).toBe(1_000);
  });
});

describe("smooth text constants", () => {
  it("splits the fade into three equal bands and keeps a positive throttle", () => {
    expect(SMOOTH_TEXT_FADE_CHARS % 3).toBe(0);
    expect(SMOOTH_TEXT_THROTTLE_MS).toBeGreaterThan(0);
  });
});
