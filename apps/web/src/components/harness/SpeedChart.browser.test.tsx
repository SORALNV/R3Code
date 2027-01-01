import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { SpeedChart } from "./SpeedChart";
import type { SourceInfo } from "./sources";
import { HarnessTabs, type HarnessView } from "./TrajectoryView";
import type { TurnPoint } from "./turnStats";
import { sumUsage } from "./usage";

const source = { instanceId: "codex", model: "test" };

const info = ((input: typeof source) => ({
  provider: input.instanceId,
  model: input.model,
  label: input.instanceId + " · " + input.model,
  icon: { driverKind: input.instanceId, displayName: input.instanceId, showBadge: false },
})) as unknown as SourceInfo;

function turn(number: number, speed: number): TurnPoint {
  return {
    id: ("run-" + number) as TurnPoint["id"],
    number,
    source,
    measured: [],
    usage: { ...sumUsage([]), output: 100, averageSpeed: speed },
    durationMs: 1000,
    time: null,
    context: null,
    compacted: false,
    itemId: null,
  };
}

it("keeps the last speed point when the turn list shrinks under the pointer", async () => {
  const turns = [turn(1, 10), turn(2, 20), turn(3, 30)];
  const open = () => {};
  await using screen = await render(
    <div className="w-128">
      <SpeedChart turns={turns} kind="total" info={info} open={open} />
    </div>,
    { router: false },
  );
  const chart = screen.getByRole("img", { name: "Speed over time" });
  const box = chart.element().getBoundingClientRect();
  await userEvent.hover(chart, {
    position: { x: Math.max(1, box.width - 1), y: box.height / 2 },
  });
  await expect.element(page.getByText("Turn 3").first()).toBeVisible();
  await screen.rerender(
    <div className="w-128">
      <SpeedChart turns={turns.slice(0, 2)} kind="total" info={info} open={open} />
    </div>,
  );
  await expect.element(page.getByText("Turn 2").first()).toBeVisible();
  await expect.element(page.getByText("Trend 20 tok/s", { exact: true })).toBeVisible();
});

it("opens on the latest 50 turns and returns to them when the tab is reopened", async () => {
  const turns = Array.from({ length: 60 }, (_, index) => turn(index + 1, 10 + index));
  const open = () => {};
  function Panel() {
    const [view, setView] = useState<HarnessView>("stats");
    return (
      <div className="flex h-96 w-128 flex-col">
        <HarnessTabs view={view} onChange={setView} />
        {view === "stats" && <SpeedChart turns={turns} kind="total" info={info} open={open} />}
      </div>
    );
  }
  await using screen = await render(<Panel />, { router: false });
  await expect.element(page.getByText("Turn 60").first()).toBeVisible();
  await expect.element(page.getByText("Turn 11", { exact: true })).toBeInTheDocument();
  await expect.element(page.getByText("Turn 10", { exact: true })).not.toBeInTheDocument();
  const chart = screen.getByRole("img", { name: "Speed over time" });
  const track = chart.element().parentElement!;
  const viewport = track.parentElement!;
  const initialWidth = track.getBoundingClientRect().width;
  await userEvent.click(screen.getByRole("button", { name: "Zoom in" }));
  expect(track.getBoundingClientRect().width).toBeGreaterThan(initialWidth);
  viewport.scrollLeft = 0;
  await userEvent.click(screen.getByRole("button", { name: "Chat" }));
  await expect
    .element(screen.getByRole("img", { name: "Speed over time" }))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Stats" }));
  await expect.element(screen.getByRole("img", { name: "Speed over time" })).toBeVisible();
  const reopened = screen.getByRole("img", { name: "Speed over time" }).element();
  expect(reopened.parentElement!.getBoundingClientRect().width).toBeCloseTo(initialWidth, 0);
  await expect.element(page.getByText("Turn 60").first()).toBeVisible();
  await expect.element(page.getByText("Turn 11", { exact: true })).toBeInTheDocument();
  await expect.element(page.getByText("Turn 10", { exact: true })).not.toBeInTheDocument();
});
