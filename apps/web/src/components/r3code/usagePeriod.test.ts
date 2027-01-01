import { enumerateDays, enumerateHourStarts, makeWindow } from "@t3tools/shared/usageFormat";
import { expect, it } from "vite-plus/test";
import { makeCustomUsageWindow } from "./usagePeriod";

const now = new Date("2026-12-01T01:23:45Z");

it("requests only the chosen hours with the same end as the 24-hour preset", () => {
  const window = makeCustomUsageWindow({ unit: "hours", amount: 6 }, now);
  expect(window).toMatchObject({
    resolution: "hour",
    sinceTime: "2026-11-30T19:23:00.000Z",
    untilTime: "2026-12-01T01:23:00.000Z",
  });
  expect(enumerateHourStarts(window!.sinceTime!, window!.untilTime!)).toHaveLength(6);
  expect(makeCustomUsageWindow({ unit: "hours", amount: 24 }, now)).toEqual(
    makeWindow(1, now, "hour"),
  );
  expect(makeCustomUsageWindow({ unit: "hours", amount: 25 }, now)).toBeNull();
});

it("uses local calendar days for a rolling number of days", () => {
  const window = makeCustomUsageWindow({ unit: "days", amount: 14 }, now)!;
  expect(window.resolution).toBe("day");
  expect(window.untilDay).toBe(makeWindow(1, now).untilDay);
  expect(enumerateDays(window.sinceDay, window.untilDay)).toHaveLength(14);
  expect(makeCustomUsageWindow({ unit: "days", amount: 1.5 }, now)).toBeNull();
});

it("keeps selected dates inclusive and fixed when refreshed later", () => {
  const period = { unit: "dates", start: "2026-10-30", end: "2026-11-02" } as const;
  const window = makeCustomUsageWindow(period, now)!;
  expect(window).toMatchObject({ resolution: "day", sinceDay: period.start, untilDay: period.end });
  expect(enumerateDays(window.sinceDay, window.untilDay)).toHaveLength(4);
  expect(makeCustomUsageWindow(period, new Date("2027-01-01"))).toEqual(window);
  expect(makeCustomUsageWindow({ ...period, start: "2026-10-32" }, now)).toBeNull();
  expect(makeCustomUsageWindow({ ...period, start: "2026-11-03" }, now)).toBeNull();
  expect(makeCustomUsageWindow({ ...period, end: "2099-11-02" }, now)).toBeNull();
});
