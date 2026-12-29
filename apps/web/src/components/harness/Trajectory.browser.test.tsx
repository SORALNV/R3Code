import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { cdp, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { environmentThreadDetails } from "../../state/threads";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { Trajectory } from "./TrajectoryView";

it("virtualizes a long thread, folds reads, reveals a jump target and shows a diff", async () => {
  const fixture = makeStreamingTimelineFixture("Streaming");
  const template = fixture.visibleTurnItems.find((row) => row.item.type === "dynamic_tool")!;
  const many = Array.from({ length: 600 }, (_, i) => ({
    ...template,
    sourceItemId: `item-${i}`,
    item: {
      ...template.item,
      id: `item-${i}`,
      status: "completed",
      ...(i % 10 === 9
        ? {
            type: "file_change",
            fileName: `file-${i}.ts`,
            diffStr: `--- a/f\n+++ b/f\n@@ -1 +1 @@\n-old-${i}\n+new-${i}\n`,
          }
        : { toolName: "Read", input: { path: `p-${i}` } }),
    },
  })) as unknown as typeof fixture.visibleTurnItems;
  const rows = Atom.make(many);
  using _rows = vi.spyOn(environmentThreadDetails, "visibleTurnItemsAtom").mockReturnValue(rows);
  using _timeline = vi
    .spyOn(environmentThreadDetails, "timelineVisibleTurnItemsAtom")
    .mockReturnValue(rows);
  const thread = { threadId: fixture.threadId, environmentId: EnvironmentId.make("test") };
  await using screen = await render(
    <div className="flex h-128 w-200 flex-col">
      <Trajectory thread={thread} bottom={0} focus="item-303" />
    </div>,
    { router: false },
  );
  const row = (id: string) => screen.container.querySelector(`[data-event="${id}"]`);
  await expect.poll(() => row("item-303")).not.toBeNull();
  expect(screen.container.querySelectorAll("[data-event]").length).toBeLessThan(100);
  await expect.element(screen.getByText("9 reads and searches").first()).toBeVisible();
  // A timeline block far away scrolls there through the virtualized list.
  await userEvent.click(screen.getByRole("button", { name: /^TOOL file_change/ }).nth(2));
  await expect.poll(() => row("item-29")).not.toBeNull();
  await userEvent.click(row("item-29")!.querySelector("button")!);
  await expect.element(screen.getByText("+new-29")).toBeVisible();
});

it("drags the time thumb across idle time without snapping it to the nearest event", async () => {
  const fixture = makeStreamingTimelineFixture("Streaming");
  const rows = Atom.make(
    fixture.visibleTurnItems.filter(({ item }) => item.type === "user_message"),
  );
  using _rows = vi.spyOn(environmentThreadDetails, "visibleTurnItemsAtom").mockReturnValue(rows);
  using _timeline = vi
    .spyOn(environmentThreadDetails, "timelineVisibleTurnItemsAtom")
    .mockReturnValue(rows);
  const thread = { threadId: fixture.threadId, environmentId: EnvironmentId.make("test") };
  await using screen = await render(
    <div className="flex h-128 w-full flex-col">
      <Trajectory thread={thread} bottom={0} focus="history-user-item" />
    </div>,
    { router: false },
  );
  const slider = screen.getByRole("slider", { name: "Time" });
  await expect.element(slider).toBeVisible();
  const input = slider.element() as HTMLInputElement;
  const box = input.getBoundingClientRect();
  const frame = window.frameElement?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const mouse = (type: "mousePressed" | "mouseMoved" | "mouseReleased", dx: number, bounds = box) =>
    cdp().send("Input.dispatchMouseEvent", {
      type,
      x: frame.left + bounds.left + dx,
      y: frame.top + bounds.top + bounds.height / 2,
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount: 1,
    });
  await mouse("mousePressed", 8);
  await mouse("mouseMoved", box.width * 0.3);
  expect(input.valueAsNumber / Number(input.max)).toBeCloseTo(0.3, 1);
  await mouse("mouseMoved", box.width * 0.7);
  await mouse("mouseReleased", box.width * 0.7);
  expect(input.valueAsNumber / Number(input.max)).toBeCloseTo(0.7, 1);
  await expect
    .poll(() =>
      screen.container
        .querySelector('[data-event][aria-current="true"]')
        ?.getAttribute("data-event"),
    )
    .toBe("live-user-item");
  await userEvent.keyboard("{ArrowLeft}");
  expect(input.valueAsNumber).toBe(0);
  await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  const blocks = screen.getByRole("button", { name: /^USER .*completed$/ });
  const first = blocks.first().element();
  const before = first.getBoundingClientRect();
  await mouse("mousePressed", before.width * 0.7, before);
  await mouse("mouseMoved", before.width * 0.7 + 45, before);
  await mouse("mouseReleased", before.width * 0.7 + 45, before);
  expect(first.getBoundingClientRect().left - before.left).toBeCloseTo(45, 0);
  await userEvent.click(blocks.last());
  await expect.element(blocks.last()).toHaveAttribute("aria-current", "true");
});
