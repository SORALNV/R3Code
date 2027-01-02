import { describe, expect, it, vi } from "vite-plus/test";

import {
  createNativeNotificationService,
  NATIVE_NOTIFICATION_EVENT,
  type NativeThreadNotification,
} from "./notifications";

function harness(handler: (action: string, value: string) => Promise<void>) {
  const bridge = vi.fn(handler);
  const target = new EventTarget();
  const service = createNativeNotificationService(bridge, target);
  const dispatch = (detail: unknown) =>
    target.dispatchEvent(new CustomEvent(NATIVE_NOTIFICATION_EVENT, { detail }));
  return { bridge, service, dispatch };
}

async function resolved() {}

describe("native macOS notifications", () => {
  it("shows only an opaque id and generic title", async () => {
    const { bridge, service } = harness(resolved);
    const notification = service.show({ id: "tag-1", title: "Approval needed" });
    expect(notification).not.toBeNull();
    await vi.waitFor(() => expect(bridge).toHaveBeenCalledOnce());
    const [action, value] = bridge.mock.calls[0]!;
    expect(action).toBe("show");
    expect(JSON.parse(value)).toEqual({ id: "tag-1", title: "Approval needed" });
    expect(value).not.toContain("secret thread");
    notification!.close();
  });

  it("routes click and dismiss events and clears delivered notifications", async () => {
    const { bridge, service, dispatch } = harness(resolved);
    const clicked = service.show({ id: "tag-1", title: "Thread completed" })!;
    const click = vi.fn(() => clicked.close());
    clicked.addEventListener("click", click);
    dispatch({ id: "tag-1", action: "click" });
    expect(click).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(bridge).toHaveBeenCalledWith("clear", "tag-1"));
    clicked.close();
    expect(bridge).toHaveBeenCalledTimes(2);

    const dismissed = service.show({ id: "tag-2", title: "Approval needed" })!;
    const close = vi.fn();
    dismissed.addEventListener("close", close);
    dispatch({ id: "tag-2", action: "dismiss" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("withdraws pending entries when native presentation fails", async () => {
    const { bridge, service } = harness(async (action) => {
      if (action === "show") throw new Error("denied");
    });
    const notification: NativeThreadNotification = service.show({
      id: "tag-3",
      title: "Thread completed",
    })!;
    const close = vi.fn();
    notification.addEventListener("close", close);
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(bridge).toHaveBeenCalledWith("show", expect.any(String));
  });

  it("handles permissions, clearing and the Dock badge", async () => {
    const { bridge, service } = harness(resolved);
    await service.prepare();
    expect(await service.requestPermission()).toBe(true);
    expect(bridge).toHaveBeenNthCalledWith(1, "prepare", "");
    expect(bridge).toHaveBeenNthCalledWith(2, "request", "");
    await service.clear();
    expect(bridge).toHaveBeenNthCalledWith(3, "clear", "*");

    expect(service.setBadge(3)).toBe(true);
    expect(bridge).toHaveBeenNthCalledWith(4, "badge", "3");
    service.setBadge(-2);
    expect(bridge).toHaveBeenNthCalledWith(5, "badge", "0");
    service.setBadge(9_999_999_999);
    expect(bridge).toHaveBeenNthCalledWith(6, "badge", "2147483647");

    const denied = harness(async () => {
      throw new Error("denied");
    });
    expect(await denied.service.requestPermission()).toBe(false);
  });

  it("stays inert without the R3Code native bridge", async () => {
    const target = new EventTarget();
    const service = createNativeNotificationService(null, target);
    expect(service.show({ id: "tag-1", title: "Thread completed" })).toBeNull();
    expect(service.setBadge(1)).toBe(false);
    expect(await service.requestPermission()).toBe(false);
    await service.prepare();
    await service.clear();
  });
});
