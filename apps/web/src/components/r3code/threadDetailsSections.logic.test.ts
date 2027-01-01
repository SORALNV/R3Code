import { describe, expect, it } from "vite-plus/test";

import { resolveThreadDetailsOrder } from "../chat/threadDetailsItems";
import {
  contextUsedPercent,
  detailsSections,
  moveBlockBetweenSections,
  setSectionCollapsed,
} from "./threadDetailsSections.logic";

const DEFAULT_ORDER = resolveThreadDetailsOrder({ threadDetailsOrder: [] });
const ids = (order: Parameters<typeof detailsSections>[0]) =>
  detailsSections(order).map((section) => section.id);

describe("detailsSections", () => {
  it("gathers environment and usage even when separated in the saved order", () => {
    const sections = detailsSections(["context", "environment", "servers", "usage", "git"]);
    expect(sections.map(({ title, blocks }) => [title, blocks])).toEqual([
      ["Usage", ["context", "usage"]],
      ["Environment", ["environment", "git"]],
      [null, ["servers"]],
    ]);
  });
});

describe("moveBlockBetweenSections", () => {
  it("moves a single row within its section", () => {
    const order = moveBlockBetweenSections(DEFAULT_ORDER, "machineLoad", "usage");
    expect(order.slice(-3)).toEqual(["context", "machineLoad", "usage"]);
    expect(ids(order)).toEqual(ids(DEFAULT_ORDER));
  });

  it("brings the whole section when a row is dropped into another one", () => {
    const order = moveBlockBetweenSections(DEFAULT_ORDER, "context", "openIn");
    expect(ids(order).slice(0, 2)).toEqual(["usage", "environment"]);
    expect(order.slice(0, 3)).toEqual(["context", "usage", "machineLoad"]);
  });

  it("returns to the default order, saved empty", () => {
    const order = moveBlockBetweenSections(DEFAULT_ORDER, "context", "environment");
    expect(moveBlockBetweenSections(order, "context", "tasks")).toEqual([]);
  });
});

describe("section collapse and summary helpers", () => {
  it("toggles collapsed section ids without duplicates", () => {
    expect(setSectionCollapsed([], "usage", true)).toEqual(["usage"]);
    expect(setSectionCollapsed(["usage"], "usage", true)).toEqual(["usage"]);
    expect(setSectionCollapsed(["usage"], "usage", false)).toEqual([]);
  });

  it("rounds context usage into a percentage", () => {
    expect(contextUsedPercent(null)).toBeNull();
    expect(contextUsedPercent(41.6)).toBe(42);
    expect(contextUsedPercent(-2)).toBe(0);
    expect(contextUsedPercent(120)).toBe(100);
  });
});
