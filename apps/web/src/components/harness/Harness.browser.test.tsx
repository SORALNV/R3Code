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
import { HarnessTabs, Trajectory, type HarnessView } from "./TrajectoryView";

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
    const [view, setView] = useState<HarnessView>("chat");
    return (
      <div className="flex h-128 w-full flex-col">
        <HarnessTabs view={view} onChange={setView} />
        {view === "trajectory" && <Trajectory thread={thread} bottom={0} />}
        <Telemetry
          thread={thread}
          context={context}
          onOpenContext={() => setView("context")}
          onToggleTrajectory={() =>
            setView((value) => (value === "trajectory" ? "chat" : "trajectory"))
          }
        />
      </div>
    );
  }
  await using screen = await render(<Panel />, { router: false });
  await userEvent.click(screen.getByRole("button", { name: /Ctx 42.1k/ }));
  await expect.element(page.getByText(/75.0%/)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: /steps/ })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "2 tools" }));
  const lane = screen.getByRole("button", { name: "TOOL read_file · completed", exact: true });
  await expect.element(lane).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "2 tools" }));
  await expect.element(lane).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "2 tools" }));
  await userEvent.click(lane);
  await userEvent.click(screen.getByRole("button", { name: /index.ts/ }));
  await expect.element(screen.getByText("Payload")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: /index.ts/ }));
  await expect.element(screen.getByText("Payload")).not.toBeInTheDocument();
  const width = lane.element().getBoundingClientRect().width;
  await userEvent.click(screen.getByRole("button", { name: "Duration" }));
  expect(lane.element().getBoundingClientRect().width).toBeGreaterThan(width);
  const zoomed = () => lane.element().getBoundingClientRect().width;
  const before = zoomed();
  await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  expect(zoomed()).toBeGreaterThan(before);
  await userEvent.click(screen.getByRole("button", { name: "Show all" }));
  expect(zoomed()).toBeCloseTo(before, 0);
  lane
    .element()
    .dispatchEvent(
      new WheelEvent("wheel", { ctrlKey: true, deltaY: -50, bubbles: true, cancelable: true }),
    );
  expect(zoomed()).toBeGreaterThan(before);
  await userEvent.click(screen.getByRole("button", { name: "2 Calls" }));
  expect(screen.container.querySelectorAll("[data-event]")).toHaveLength(2);
  await screen.getByRole("searchbox").fill("contents");
  expect(screen.container.querySelectorAll("[data-event]")).toHaveLength(1);
  using _download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  using urls = vi.spyOn(URL, "createObjectURL");
  await userEvent.click(screen.getByRole("button", { name: "Export" }));
  await expect.element(page.getByLabelText("Export preview")).not.toHaveTextContent("Contents");
  await userEvent.click(page.getByRole("switch", { name: "Include tool output" }));
  await userEvent.click(page.getByRole("button", { name: "Download" }));
  await userEvent.keyboard("{Escape}");
  const blob = urls.mock.calls.at(-1)?.[0];
  if (!(blob instanceof Blob)) throw new Error("Missing export");
  expect(JSON.parse(await blob.text()).events).toMatchObject([
    { turn: 2, role: "TOOL", name: "read_file", result: "Contents", durationMs: 2000 },
  ]);
  await userEvent.click(screen.getByRole("button", { name: "Chat" }));
  await expect.element(screen.getByRole("searchbox")).not.toBeInTheDocument();
});

import { AnalyticsLauncher } from "./AnalyticsLauncher";
import { WorkInsights } from "./WorkInsights";

it("opens the analytics dashboard without a thread and previews an in-memory dataset", async () => {
  await using screen = await render(<AnalyticsLauncher thread={null} />);
  await userEvent.click(screen.getByRole("button", { name: "Analytics" }));
  await expect.element(page.getByRole("button", { name: "Choose file" })).toBeInTheDocument();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(
    input,
    new File(
      [JSON.stringify({ messages: [{ role: "user", content: "review the widget" }] })],
      "task.json",
      { type: "application/json" },
    ),
  );
  await expect.element(page.getByText("review the widget").first()).toBeInTheDocument();
  await userEvent.click(page.getByRole("button", { name: "Clear" }));
  await expect.element(page.getByText("review the widget")).not.toBeInTheDocument();
});

it("links repeated failures back to the command and shows the latest check", async () => {
  const fixture = makeStreamingTimelineFixture("Streaming");
  const items = Array.from({ length: 3 }, (_, i) => ({
    ...fixture.visibleTurnItems[0]!,
    item: {
      ...fixture.visibleTurnItems[0]!.item,
      id: "cmd-" + i,
      type: "command_execution",
      input: "pnpm test",
      exitCode: 1,
      status: "failed",
    },
  })) as unknown as typeof fixture.visibleTurnItems;
  using _timeline = vi
    .spyOn(environmentThreadDetails, "timelineVisibleTurnItemsAtom")
    .mockReturnValue(Atom.make(items));
  const open = vi.fn();
  await using screen = await render(
    <WorkInsights
      partial={false}
      thread={{ threadId: fixture.threadId, environmentId: EnvironmentId.make("test") }}
      openEvent={open}
    />,
  );
  await expect.element(screen.getByText("pnpm test")).toBeVisible();
  await userEvent.click(screen.getByText("Repeated command failures"));
  expect(open).toHaveBeenCalledWith("cmd-2");
});
