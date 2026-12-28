import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { deriveLatestContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { it, expect, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { environmentThreadDetails } from "../../state/threads";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { Telemetry } from "./Telemetry";
import { HarnessTabs, Trajectory } from "./TrajectoryView";

it("switches from telemetry to lanes, inspects a tool and searches its result", async () => {
  const fixture = makeStreamingTimelineFixture("Streaming");
  const rows = Atom.make(
    fixture.visibleTurnItems.map((row) =>
      row.item.type === "dynamic_tool"
        ? {
            ...row,
            item: { ...row.item, startedAt: fixture.base("start", fixture.runId, 4).startedAt },
          }
        : row,
    ),
  );
  using _rows = vi.spyOn(environmentThreadDetails, "visibleTurnItemsAtom").mockReturnValue(rows);
  using _timeline = vi
    .spyOn(environmentThreadDetails, "timelineVisibleTurnItemsAtom")
    .mockReturnValue(rows);
  const thread = { threadId: fixture.threadId, environmentId: EnvironmentId.make("test") };
  const context = deriveLatestContextWindowSnapshot([], {
    usedTokens: 42100,
    maxTokens: 200000,
    inputTokens: 40000,
    cachedInputTokens: 30000,
    updatedAt: fixture.time(7),
  });
  function Panel() {
    const [open, setOpen] = useState(false);
    return (
      <div className="flex h-128 w-full flex-col">
        <HarnessTabs active={open} onChange={setOpen} />
        {open && <Trajectory thread={thread} bottom={0} />}
        <Telemetry thread={thread} context={context} onTrajectory={() => setOpen(true)} />
      </div>
    );
  }
  await using screen = await render(<Panel />, { router: false });
  await userEvent.click(screen.getByRole("button", { name: /Ctx 42.1k/ }));
  await expect.element(page.getByText(/75.0%/)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole("button", { name: "2 tools" }));
  const lane = screen.getByRole("button", { name: "TOOL read_file · completed", exact: true });
  await expect.element(lane).toBeVisible();
  await userEvent.click(lane);
  await userEvent.click(screen.getByRole("button", { name: /index.ts/ }));
  await expect.element(screen.getByText("Payload")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /index.ts/ }));
  await expect.element(screen.getByText("Payload")).not.toBeInTheDocument();
  const width = lane.element().getBoundingClientRect().width;
  await userEvent.click(screen.getByRole("button", { name: "Duration" }));
  expect(lane.element().getBoundingClientRect().width).toBeGreaterThan(width);
  await userEvent.click(screen.getByRole("button", { name: "2 Calls" }));
  expect(screen.container.querySelectorAll("[data-event]")).toHaveLength(2);
  await screen.getByRole("searchbox").fill("contents");
  expect(screen.container.querySelectorAll("[data-event]")).toHaveLength(1);
  using _download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  using urls = vi.spyOn(URL, "createObjectURL");
  await userEvent.click(screen.getByRole("button", { name: "Export" }));
  const blob = urls.mock.calls.at(-1)?.[0];
  if (!(blob instanceof Blob)) throw new Error("Missing export");
  expect(JSON.parse(await blob.text())).toMatchObject([
    { turn: 2, role: "TOOL", name: "read_file", result: "Contents", durationMs: 2000 },
  ]);
  await userEvent.click(screen.getByRole("button", { name: "Chat" }));
  await expect.element(screen.getByRole("searchbox")).not.toBeInTheDocument();
});
