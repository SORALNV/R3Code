import { expect, it } from "vite-plus/test";
import { MAX_USAGE_DAYS, MAX_USAGE_HOURS } from "./usagePeriod";
import { validateCustomUsagePeriod } from "./usagePeriodValidation";

const now = new Date("2026-12-01T01:23:45Z");

it("reports which numeric period bounds were missed", () => {
  expect(validateCustomUsagePeriod({ unit: "days", amount: 14 }, now)).toBeNull();
  expect(validateCustomUsagePeriod({ unit: "days", amount: 0 }, now)).toEqual({
    kind: "range",
    max: MAX_USAGE_DAYS,
  });
  expect(validateCustomUsagePeriod({ unit: "days", amount: 1.5 }, now)).toEqual({
    kind: "range",
    max: MAX_USAGE_DAYS,
  });
  expect(validateCustomUsagePeriod({ unit: "days", amount: MAX_USAGE_DAYS + 1 }, now)).toEqual({
    kind: "range",
    max: MAX_USAGE_DAYS,
  });
  expect(validateCustomUsagePeriod({ unit: "hours", amount: 6 }, now)).toBeNull();
  expect(validateCustomUsagePeriod({ unit: "hours", amount: MAX_USAGE_HOURS + 1 }, now)).toEqual({
    kind: "range",
    max: MAX_USAGE_HOURS,
  });
});

it("distinguishes missing, reversed, future and oversized date ranges", () => {
  expect(
    validateCustomUsagePeriod({ unit: "dates", start: "2026-11-01", end: "2026-11-02" }, now),
  ).toBeNull();
  expect(validateCustomUsagePeriod({ unit: "dates", start: "", end: "2026-11-02" }, now)).toEqual({
    kind: "dates-required",
  });
  expect(
    validateCustomUsagePeriod({ unit: "dates", start: "2026-11-03", end: "2026-11-02" }, now),
  ).toEqual({ kind: "date-order" });
  expect(
    validateCustomUsagePeriod({ unit: "dates", start: "2026-12-01", end: "2026-12-02" }, now),
  ).toEqual({ kind: "date-future" });
  expect(
    validateCustomUsagePeriod({ unit: "dates", start: "2016-01-01", end: "2026-11-30" }, now),
  ).toEqual({ kind: "date-range" });
});
