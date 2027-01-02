import { makeWindow } from "@t3tools/shared/usageFormat";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { UsagePeriodPicker } from "./UsagePeriodPicker";

it("shows a numeric input error instead of applying an invalid amount", async () => {
  const onSelect = vi.fn();
  await using _screen = await render(
    <UsagePeriodPicker period={undefined} window={makeWindow(7)} onSelect={onSelect} />,
  );
  await page.getByRole("button", { name: "Custom range" }).click();
  const days = page.getByRole("spinbutton", { name: "Days" });
  await days.fill("0");
  await page.getByRole("button", { name: "Apply range" }).click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Enter a whole number from 1 to 3660.");
  expect(onSelect).not.toHaveBeenCalled();

  await days.fill("17");
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Apply range" }).click();
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(
    { unit: "days", amount: 17 },
    expect.objectContaining({ resolution: "day" }),
  );
});

it("shows a date-order error for reversed dates", async () => {
  const onSelect = vi.fn();
  await using _screen = await render(
    <UsagePeriodPicker
      period={{ unit: "dates", start: "2025-11-01", end: "2025-11-30" }}
      window={makeWindow(7)}
      onSelect={onSelect}
    />,
  );
  await page.getByRole("button", { name: "Custom range" }).click();
  await page.getByLabelText("Start date").fill("2025-11-12");
  await page.getByLabelText("End date").fill("2025-11-06");
  await page.getByRole("button", { name: "Apply range" }).click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("The start date must be on or before the end date.");
  expect(onSelect).not.toHaveBeenCalled();
});
