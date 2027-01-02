import { expect, it } from "vite-plus/test";

import { clearPendingMenuEvent, takePendingMenuEvents } from "./menuEvents";

function menuWindow(value?: unknown) {
  const target: { __r3PendingMenu?: unknown } = {};
  if (value !== undefined) target.__r3PendingMenu = value;
  return target as unknown as Window;
}

function pending(target: Window): unknown {
  return (target as unknown as { __r3PendingMenu?: unknown }).__r3PendingMenu;
}

it("consumes early menu events queued on the window", () => {
  const target = menuWindow("account");
  expect(takePendingMenuEvents(target)).toEqual(["account"]);
  expect(pending(target)).toBeUndefined();
  expect(takePendingMenuEvents(target)).toEqual([]);
});

it("drains queued menu events in order and ignores unknown values", () => {
  const target = menuWindow(["account", "ignored", "environments"]);
  expect(takePendingMenuEvents(target)).toEqual(["account", "environments"]);
  expect(pending(target)).toBeUndefined();
  expect(takePendingMenuEvents(menuWindow("other"))).toEqual([]);
});

it("keeps other queued menu events when a live event is handled", () => {
  const target = menuWindow(["account", "environments"]);
  clearPendingMenuEvent("account", target);
  expect(pending(target)).toBe("environments");
  clearPendingMenuEvent("environments", target);
  expect(pending(target)).toBeUndefined();
});
