export type R3MenuEvent = "account" | "environments";

type R3MenuWindow = Window & { __r3PendingMenu?: unknown };

function normalizePendingMenu(value: unknown): R3MenuEvent[] {
  if (value === "account" || value === "environments") return [value];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is R3MenuEvent => item === "account" || item === "environments");
}

export function takePendingMenuEvents(target: Window = window): R3MenuEvent[] {
  const holder = target as R3MenuWindow;
  const events = normalizePendingMenu(holder.__r3PendingMenu);
  delete holder.__r3PendingMenu;
  return events;
}

export function clearPendingMenuEvent(event: R3MenuEvent, target: Window = window): void {
  const holder = target as R3MenuWindow;
  const pending = normalizePendingMenu(holder.__r3PendingMenu);
  if (pending.length === 0) return;
  const remaining = pending.filter((item) => item !== event);
  if (remaining.length === 0) {
    delete holder.__r3PendingMenu;
    return;
  }
  holder.__r3PendingMenu = remaining.length === 1 ? remaining[0] : remaining;
}
