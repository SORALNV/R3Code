import { makeWindow } from "@t3tools/shared/usageFormat";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { UsagePeriodPicker } from "./UsagePeriodPicker";

it("applies an arbitrary number of days and closes the picker", async () => {
  const onSelect = vi.fn();
  await using _screen = await render(
    <UsagePeriodPicker period={undefined} window={makeWindow(7)} onSelect={onSelect} />,
  );
  await page.getByRole("button", { name: "Custom range" }).click();
  const days = page.getByRole("spinbutton", { name: "Days" });
  await days.fill("17");
  await page.getByRole("button", { name: "Apply range" }).click();
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(
    { unit: "days", amount: 17 },
    expect.objectContaining({ resolution: "day" }),
  );
  await expect.element(days).not.toBeInTheDocument();
});

it("applies a date range with both endpoints", async () => {
  const onSelect = vi.fn();
  await using _screen = await render(
    <UsagePeriodPicker
      period={{ unit: "dates", start: "2025-11-01", end: "2025-11-30" }}
      window={makeWindow(7)}
      onSelect={onSelect}
    />,
    { locale: "ja" },
  );
  await page.getByRole("button", { name: "期間指定" }).click();
  await page.getByLabelText("開始日").fill("2025-11-06");
  await page.getByLabelText("終了日").fill("2025-11-12");
  await page.getByRole("button", { name: "適用" }).click();
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(
    { unit: "dates", start: "2025-11-06", end: "2025-11-12" },
    expect.objectContaining({ resolution: "day", sinceDay: "2025-11-06", untilDay: "2025-11-12" }),
  );
});
