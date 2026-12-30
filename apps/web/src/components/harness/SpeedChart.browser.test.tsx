import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { SpeedChart } from "./SpeedChart";
import type { SourceInfo } from "./sources";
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
