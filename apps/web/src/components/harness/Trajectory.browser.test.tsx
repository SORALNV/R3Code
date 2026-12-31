import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { environmentThreadDetails } from "../../state/threads";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { Trajectory } from "./TrajectoryView";
import { TrajectoryScrubber } from "./TrajectoryScrubber";
import { describeItem, indexTrajectory } from "./trajectory";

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
            diffStr: `--- a/f\n+++ b/f\n@@ -1 +1 @@\n-old-${i}\n+new-${i}\n+FIREWORKS_API_KEY=test-secret-987654321\n`,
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
  // Blocks far away are drawn once scrolled to; choosing one scrolls the virtualized list.
  const blocks = screen.getByRole("button", { name: /^TOOL file_change/ });
  expect(blocks.elements().length).toBeLessThan(60);
  blocks.first().element().closest(".overflow-x-auto")!.scrollLeft = 0;
  await expect
    .poll(() => screen.container.querySelector<HTMLElement>(".h-18 > .grid")?.style.left)
    .toBe("0%");
  await userEvent.click(blocks.nth(2));
  await expect.poll(() => row("item-29")).not.toBeNull();
  await userEvent.click(row("item-29")!.querySelector("button")!);
  await expect.element(screen.getByText("+new-29")).toBeVisible();
  expect(row("item-29")!.textContent).not.toContain("test-secret-987654321");
  await expect
    .element(screen.getByText("+FIREWORKS_API_KEY=[redacted]", { exact: true }))
    .toBeVisible();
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
  const move = (fraction: number) =>
    userEvent.hover(slider, {
      position: { x: box.width * fraction, y: box.height / 2 },
    });
  await move(11 / box.width);
  await commands.pointerDown();
  try {
    for (const fraction of [0.3, 0.7, 0.2, 0.7]) {
      await move(fraction);
      expect(input.valueAsNumber / Number(input.max)).toBeCloseTo(fraction, 1);
      expect(
        screen.container
          .querySelector('[data-event][aria-current="true"]')
          ?.getAttribute("data-event"),
      ).toBe("history-user-item");
    }
  } finally {
    await commands.pointerUp();
  }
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
  const lane = first.parentElement!;
  const rect = lane.getBoundingClientRect();
  const x = before.left + before.width * 0.7 - rect.left;
  const y = before.top + before.height / 2 - rect.top;
  await userEvent.hover(lane, { position: { x, y } });
  await commands.pointerDown();
  try {
    await userEvent.hover(lane, { position: { x: x + 45, y } });
  } finally {
    await commands.pointerUp();
  }
  expect(first.getBoundingClientRect().left - before.left).toBeCloseTo(45, 0);
  await userEvent.click(blocks.last());
  await expect.element(blocks.last()).toHaveAttribute("aria-current", "true");
});

it("drags the time thumb on a stable scale while new events arrive", async () => {
  const fixture = makeStreamingTimelineFixture("Streaming");
  const steps = indexTrajectory(fixture.visibleTurnItems).entries.map((entry) => ({
    ...entry,
    data: describeItem(entry.row.item),
  }));
  const onSeek = vi.fn();
  const view = (count: number) => (
    <TrajectoryScrubber steps={steps.slice(0, count)} cursor={null} onSeek={onSeek} />
  );
  await using screen = await render(view(2), { router: false });
  const slider = screen.getByRole("slider", { name: "Time" });
  const input = slider.element() as HTMLInputElement;
  const max = input.max;
  const { width, height } = input.getBoundingClientRect();
  await userEvent.hover(slider, { position: { x: width / 2, y: height / 2 } });
  await commands.pointerDown();
  try {
    await screen.rerender(view(steps.length));
    expect(input.max).toBe(max);
    expect(input.valueAsNumber / Number(max)).toBeCloseTo(0.5, 1);
    await userEvent.hover(slider, { position: { x: 2, y: height / 2 } });
    expect(input.valueAsNumber).toBe(0);
    expect(onSeek).not.toHaveBeenCalled();
  } finally {
    await commands.pointerUp();
  }
  expect(onSeek).toHaveBeenCalledExactlyOnceWith("history-user-item");
  expect(Number(input.max)).toBeGreaterThan(Number(max));
});

it("masks credentials in trajectory details while raw export stays explicit", async () => {
  const fixture = makeStreamingTimelineFixture("Streaming");
  const secret = "sk-abcdefghijklmnopqrstu";
  const rows = Atom.make(
    fixture.visibleTurnItems.map((row) =>
      row.item.id === "live-work"
        ? {
            ...row,
            item: {
              ...row.item,
              toolName: "read_file",
              input: { path: "x", token: secret },
              output: `Authorization: Bearer abcdefghijklmnop123\n${secret}`,
            },
          }
        : row,
    ) as unknown as typeof fixture.visibleTurnItems,
  );
  using _rows = vi.spyOn(environmentThreadDetails, "visibleTurnItemsAtom").mockReturnValue(rows);
  using _timeline = vi
    .spyOn(environmentThreadDetails, "timelineVisibleTurnItemsAtom")
    .mockReturnValue(rows);
  const thread = { threadId: fixture.threadId, environmentId: EnvironmentId.make("test") };
  await using screen = await render(
    <div className="flex h-128 w-200 flex-col">
      <Trajectory thread={thread} bottom={0} focus="live-work" />
    </div>,
    { router: false },
  );
  const row = () => screen.container.querySelector(`[data-event="live-work"]`);
  await expect.poll(() => row()).not.toBeNull();
  await userEvent.click(row()!.querySelector("button")!);
  await expect.element(screen.getByText("Payload")).toBeVisible();
  expect(screen.container.textContent).not.toContain(secret);
  expect(screen.container.textContent).not.toContain("abcdefghijklmnop123");
  expect(screen.container.textContent).toContain("[redacted]");

  using _download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await userEvent.click(screen.getByRole("button", { name: "Export" }));
  const preview = page.getByLabelText("Export preview");
  await expect.poll(() => preview.element().textContent ?? "").not.toContain(secret);
  await userEvent.click(page.getByRole("switch", { name: "Redact secrets" }));
  await expect.poll(() => preview.element().textContent ?? "").toContain(secret);
});
