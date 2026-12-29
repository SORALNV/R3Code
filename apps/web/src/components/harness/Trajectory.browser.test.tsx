import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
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
