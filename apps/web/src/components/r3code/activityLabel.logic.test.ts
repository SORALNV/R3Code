import { describe, expect, it } from "vite-plus/test";

import {
  followActivity,
  MIN_DISPLAY_MS,
  THINKING_DELAY_MS,
  type ReceivedActivity,
} from "./activityLabel.logic";

const received = (
  key: string,
  delayPassed: boolean,
  options: Partial<ReceivedActivity<string>> = {},
): ReceivedActivity<string> => ({
  threadKey: "thread",
  scope: "group",
  key,
  content: key,
  thinking: false,
  atTurnStart: false,
  delayPassed,
  ...options,
});
const thinking = (delayPassed: boolean, options: Partial<ReceivedActivity<string>> = {}) =>
  received("thinking", delayPassed, { thinking: true, scope: "none", ...options });
const start = followActivity(null, received("read", false), () => 0);

describe("followActivity", () => {
  it("keeps the shown tool while its second has not passed", () => {
    expect(start.until).toBe(MIN_DISPLAY_MS);
    expect(followActivity(start, received("search", false), () => 200)).toBe(start);
  });

  it("moves straight to the newest one, with the previous one leaving", () => {
    const next = followActivity(start, received("edit", true), () => 1_000);
    expect(next).toMatchObject({ key: "edit", previous: { key: "read" }, until: 2_000 });
    expect(followActivity(next, received("edit", true), () => 2_000).previous).toBeNull();
  });

  it("updates the same tool's text without restarting it", () => {
    const done = { ...received("read", false), content: "read done" };
    const after = followActivity(start, done, () => 200);
    expect(after).toEqual({ ...start, content: "read done" });
    expect(followActivity(after, done, () => 300)).toBe(after);
  });

  it("keeps a finished tool while the following thinking has not lasted a second", () => {
    const after = (delayPassed: boolean) => thinking(delayPassed, { scope: "group" });
    const grace = followActivity(start, after(true), () => 5_000);
    expect(grace).toMatchObject({ key: "read", until: 5_000 + THINKING_DELAY_MS });
    expect(followActivity(grace, after(false), () => 5_500)).toBe(grace);
    expect(followActivity(grace, after(true), () => 6_000).key).toBe("thinking");
  });

  it("does not wait for that grace when another tool arrives", () => {
    const grace = followActivity(start, thinking(true, { scope: "group" }), () => 5_000);
    const free = followActivity(grace, received("search", false), () => 5_200);
    expect(free).toMatchObject({ key: "read", until: MIN_DISPLAY_MS });
    expect(followActivity(free, received("search", true), () => 5_200).key).toBe("search");
  });

  it("frees the place of a tool already passed into history", () => {
    const other = followActivity(start, received("search", false, { scope: "other" }), () => 200);
    expect(other.key).toBe("search");
  });

  it("shows thinking between two tools only when it lasts", () => {
    const waiting = followActivity(start, thinking(false), () => 200);
    expect(waiting).toMatchObject({ content: null, until: 200 + THINKING_DELAY_MS });
    expect(followActivity(waiting, thinking(false), () => 400)).toBe(waiting);
    expect(followActivity(waiting, received("search", false), () => 400).key).toBe("search");
    expect(followActivity(waiting, thinking(true), () => 1_200).key).toBe("thinking");
  });

  it("shows thinking immediately at the start of a turn, then keeps it one second", () => {
    const first = followActivity(null, thinking(false, { atTurnStart: true }), () => 0);
    expect(first.key).toBe("thinking");
    expect(followActivity(first, received("read", false), () => 200)).toBe(first);
    expect(followActivity(first, received("read", true), () => 1_000).key).toBe("read");
  });

  it("starts over in another thread", () => {
    const other = followActivity(
      start,
      received("search", false, { threadKey: "other" }),
      () => 200,
    );
    expect(other).toMatchObject({ key: "search", previous: null });
  });
});
