import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { deriveLatestContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import {
  EMPTY_THREAD_HISTORY_META,
  type ThreadHistoryMeta,
} from "@t3tools/client-runtime/state/threads";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { it, expect, vi } from "vite-plus/test";
import { commands, page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { Agents } from "./Agents";
import { ContextChart } from "./ContextChart";
import { ContextView } from "./ContextView";
import { Stats } from "./Stats";
import { Telemetry } from "./Telemetry";
import { HarnessTabs, HistoryButton, Trajectory, type HarnessView } from "./TrajectoryView";

it("keeps the Context graph in place while moving between turns with different breakdowns", async () => {
  const makeSegments = (...labels: string[]) =>
    labels.map((name) => ({
      key: name,
      name,
      value: 42,
      color: "bg-blue-500",
      fill: "var(--color-blue-500)",
    }));
  const point = {
    max: 200_000,
    compacted: false,
    source: null,
    description: "",
  };
  await using screen = await render(
    <div className="w-128">
      <ContextChart
        info={() => {
          throw new Error("Fixture has no provider labels");
        }}
        onOpen={() => {}}
        points={[
          {
            ...point,
            key: "earlier",
            label: "1",
            title: "Turn 1 · 42 tok",
            used: 42,
            segments: makeSegments("Unknown"),
            note: "Breakdown unavailable",
          },
          {
            ...point,
            key: "latest",
            label: "2",
            title: "Turn 2 · 252 / 200k tok · +210",
            used: 252,
            segments: makeSegments(
              "System prompt",
              "Tool schemas",
              "Retained after compaction",
              "Your messages",
              "Replies",
              "Tool results",
            ),
          },
        ]}
      />
    </div>,
    { router: false },
  );
  const graph = screen.getByRole("img", { name: "Context over time" });
  await expect.element(screen.getByText("Retained after compaction")).toBeVisible();
  const top = graph.element().getBoundingClientRect().top;
  await userEvent.hover(graph, { position: { x: 10, y: 10 } });
  await expect.element(screen.getByText("Breakdown unavailable")).toBeVisible();
  expect(graph.element().getBoundingClientRect().top).toBeCloseTo(top, 1);
  await expect.element(screen.getByText("Retained after compaction")).not.toBeInTheDocument();
  await userEvent.hover(graph, {
    position: { x: graph.element().getBoundingClientRect().width - 10, y: 10 },
  });
  await expect.element(screen.getByText("Retained after compaction")).toBeVisible();
  expect(graph.element().getBoundingClientRect().top).toBeCloseTo(top, 1);
});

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
          onOpenStats={() => setView("stats")}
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

it("fills a gap and loads older history automatically, stopping for a manual retry on error", async () => {
  const { threadId } = makeStreamingTimelineFixture("Streaming");
  const thread = { threadId, environmentId: EnvironmentId.make("test") };
  const older = { ...EMPTY_THREAD_HISTORY_META, historyCursor: "first", hasMoreHistory: true };
  const history = Atom.make<ThreadHistoryMeta>({
    ...older,
    gaps: [{ seamItemId: "seam", cursor: "gap", ordinal: 5, afterOrdinal: 1 }],
  });
  using _history = vi.spyOn(environmentThreadDetails, "historyAtom").mockReturnValue(history);
  using load = vi
    .spyOn(threadEnvironment.loadEarlierHistory, "run")
    .mockImplementationOnce((registry) =>
      Effect.sync(() => {
        registry.set(history, older);
        return { _tag: "loaded" as const };
      }),
    )
    .mockReturnValueOnce(Effect.succeed({ _tag: "error", message: "offline" }))
    .mockReturnValue(Effect.succeed({ _tag: "noop" }));
  await using screen = await render(<HistoryButton thread={thread} anchors={[]} />, {
    router: false,
  });
  const retry = screen.getByRole("button", { name: "Retry history" });
  await expect.element(retry).toBeVisible();
  expect(load.mock.calls.map(([, request]) => request.input)).toEqual([
    { threadId, gapSeamItemId: "seam" },
    { threadId, throughStart: true },
  ]);
  await userEvent.click(retry);
  await expect.element(screen.getByRole("button", { name: "Load more history" })).toBeEnabled();
  expect(load).toHaveBeenCalledTimes(3);
});

it("shows only the latest 50 turns in the Context graphs and reopens at the latest", async () => {
  const fixture = makeStreamingTimelineFixture("Streaming");
  const thread = { threadId: fixture.threadId, environmentId: EnvironmentId.make("test") };
  const runs = Array.from({ length: 60 }, (_, i) => ({
    ...fixture.base("run-" + i, fixture.runId, i),
    completedAt: fixture.base("end", fixture.runId, i + 1).completedAt,
    providerInstanceId: "codex",
    modelSelection: { model: "test" },
  }));
  const providerTurns = runs.map((run, i) => ({
    ...run,
    id: "turn-" + i,
    providerThreadId: "provider",
    model: "test",
    tokenUsage: { usedTokens: 1000 + i * 100, maxTokens: 2000 },
    turnTokenUsage: { inputTokens: 1000 + i * 10, cachedInputTokens: 500, outputTokens: 100 },
  }));
  const template = fixture.visibleTurnItems.find((row) => row.item.type === "user_message")!;
  const rows = runs.map((run, i) => ({
    ...template,
    item: {
      ...template.item,
      id: "item-" + i,
      runId: run.id,
      providerTurnId: providerTurns[i]!.id,
    },
  }));
  using _outline = vi
    .spyOn(environmentThreadDetails, "threadOutlineAtom")
    .mockReturnValue(
      Atom.make({ projection: { runs, providerTurns, subagents: [], attempts: [] } }) as never,
    );
  using _timeline = vi
    .spyOn(environmentThreadDetails, "timelineVisibleTurnItemsAtom")
    .mockReturnValue(Atom.make(rows) as never);
  function Panel() {
    const [view, setView] = useState<HarnessView>("context");
    return (
      <div className="flex h-96 w-64 flex-col">
        <HarnessTabs view={view} onChange={setView} />
        {view === "context" && (
          <ContextView thread={thread} bottom={0} context={null} openEvent={() => {}} />
        )}
      </div>
    );
  }
  await using screen = await render(<Panel />, { router: false });
  const first = screen.getByRole("button", { name: /^Turn 11 ·/ });
  await expect.element(first).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^Turn 60 ·/ })).toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /^Turn 10 ·/ })).not.toBeInTheDocument();
  await expect.element(screen.getByText("Turn 11", { exact: true })).toBeInTheDocument();
  await expect.element(screen.getByText("Turn 10", { exact: true })).not.toBeInTheDocument();
  const scroller = first.element().parentElement!.parentElement!.parentElement!;
  expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);
  await vi.waitFor(() => expect(scroller.scrollLeft).toBeGreaterThan(0));
  const lastLabel = screen.getByText("Turn 60", { exact: true }).element().getBoundingClientRect();
  expect(lastLabel.right).toBeLessThanOrEqual(scroller.getBoundingClientRect().right + 1);
  scroller.scrollLeft = 0;
  await vi.waitFor(() => expect(scroller.scrollLeft).toBe(0));
  const firstLabel = screen.getByText("Turn 11", { exact: true }).element().getBoundingClientRect();
  expect(firstLabel.left).toBeGreaterThanOrEqual(scroller.getBoundingClientRect().left - 1);
  await userEvent.click(screen.getByRole("button", { name: "Cache", exact: true }));
  const legendLabel = screen.getByText("Read from cache", { exact: true }).element();
  expect(legendLabel.className).toContain("truncate");
  expect(legendLabel.getBoundingClientRect().height).toBeLessThanOrEqual(24);
  await userEvent.click(screen.getByRole("button", { name: "Chat" }));
  await expect.element(screen.getByRole("button", { name: /^Turn 11 ·/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Context" }));
  const reopened = screen.getByRole("button", { name: /^Turn 11 ·/ });
  await expect.element(reopened).toBeVisible();
  const reopenedScroller = reopened.element().parentElement!.parentElement!.parentElement!;
  await vi.waitFor(() =>
    expect(reopenedScroller.scrollLeft).toBeCloseTo(
      reopenedScroller.scrollWidth - reopenedScroller.clientWidth,
      0,
    ),
  );
  await expect.element(screen.getByText("Turn 11", { exact: true })).toBeInTheDocument();
  await expect.element(screen.getByText("Turn 10", { exact: true })).not.toBeInTheDocument();
});

it.each([
  { name: "Context", View: ContextView },
  { name: "Stats", View: Stats },
  { name: "Agents", View: Agents },
])("drags the $name graph right and back without opening a row", async ({ View }) => {
  const fixture = makeStreamingTimelineFixture("Streaming");
  const thread = { threadId: fixture.threadId, environmentId: EnvironmentId.make("test") };
  const runs = Array.from({ length: 5 }, (_, i) => ({
    ...fixture.base("run-" + i, fixture.runId, i),
    completedAt: fixture.base("end", fixture.runId, i + 1).completedAt,
    providerInstanceId: "codex",
    modelSelection: { model: "test" },
  }));
  const providerTurns = runs.map((run, i) => ({
    ...run,
    id: "turn-" + i,
    providerThreadId: "provider",
    model: "test",
    tokenUsage: { usedTokens: 1000 + i * 100, maxTokens: 2000 },
  }));
  const template = fixture.visibleTurnItems.find((row) => row.item.type === "user_message")!;
  const rows = runs.map((run, i) => ({
    ...template,
    item: {
      ...template.item,
      id: "item-" + i,
      runId: run.id,
      providerTurnId: providerTurns[i]!.id,
    },
  }));
  const subagents = [
    {
      ...runs[0],
      parentNodeId: "root",
      title: "Agent task",
      prompt: "Task",
      result: "Done",
      childThreadId: null,
      completedAt: runs.at(-1)!.startedAt,
    },
  ];
  using _outline = vi
    .spyOn(environmentThreadDetails, "threadOutlineAtom")
    .mockReturnValue(
      Atom.make({ projection: { runs, providerTurns, subagents, attempts: [] } }) as never,
    );
  using _timeline = vi
    .spyOn(environmentThreadDetails, "timelineVisibleTurnItemsAtom")
    .mockReturnValue(Atom.make(rows) as never);
  const openEvent = vi.fn();
  await using screen = await render(
    <div className="flex h-96 w-128 flex-col">
      <View thread={thread} bottom={0} context={null} openEvent={openEvent} />
    </div>,
    { router: false },
  );
  await userEvent.click(screen.getByRole("button", { name: "Zoom in", exact: true }).first());
  const track = screen.container.querySelector<HTMLElement>('[style*="--zoom:"]')!;
  const zoomed = track.getBoundingClientRect().width;
  await userEvent.click(screen.getByRole("button", { name: "Zoom out", exact: true }).first());
  expect(track.getBoundingClientRect().width).toBeLessThan(zoomed);
  await userEvent.click(screen.getByRole("button", { name: "Zoom in", exact: true }).first());
  expect(track.getBoundingClientRect().width).toBeCloseTo(zoomed, 0);
  const view = track.parentElement!;
  const bar =
    View === Agents
      ? track.querySelector("li > div[aria-hidden] > div")!
      : View === ContextView
        ? track.querySelector('[role="img"][aria-label="Context over time"]')!
        : track.querySelectorAll("button")[3]!.querySelector("span > span")!;
  view.scrollIntoView({ block: "center" });
  const rect = view.getBoundingClientRect();
  const start = bar.getBoundingClientRect();
  expect(start.width).toBeGreaterThan(0);
  expect(start.height).toBeGreaterThan(0);
  const x = start.left + start.width / 2 - rect.left;
  const y = start.top + start.height / 2 - rect.top;
  expect(x).toBeGreaterThan(0);
  expect(x + 44).toBeLessThan(rect.width);
  await userEvent.hover(view, { position: { x, y } });
  await commands.pointerDown();
  try {
    await userEvent.hover(view, { position: { x: x + 44, y } });
    expect(bar.getBoundingClientRect().left - start.left).toBeCloseTo(44, 0);
    await userEvent.hover(view, { position: { x, y } });
    expect(bar.getBoundingClientRect().left - start.left).toBeCloseTo(0, 0);
  } finally {
    await commands.pointerUp();
  }
  expect(openEvent).not.toHaveBeenCalled();
  expect(view.hasAttribute("data-panning")).toBe(false);
  if (View === Agents) {
    const agent = screen.getByRole("button", { name: /Agent task/ });
    await expect.element(agent).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(agent);
    await expect.element(agent).toHaveAttribute("aria-expanded", "true");
  } else {
    const detail = screen.getByText(/Estimated additions/);
    await expect.element(detail).not.toBeInTheDocument();
    await userEvent.click(bar);
    if (View === ContextView) await expect.element(detail).toBeInTheDocument();
    else expect(openEvent).toHaveBeenCalledWith("item-3");
  }
});
