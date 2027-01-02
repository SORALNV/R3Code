import { makeWindow } from "@t3tools/shared/usageFormat";
import {
  MAX_USAGE_DAYS,
  MAX_USAGE_HOURS,
  makeCustomUsageWindow,
  type CustomUsagePeriod,
} from "./usagePeriod";

export type UsagePeriodInputError =
  | { readonly kind: "range"; readonly max: number }
  | { readonly kind: "dates-required" }
  | { readonly kind: "date-order" }
  | { readonly kind: "date-future" }
  | { readonly kind: "date-range" };

function isDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const stamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value;
}

export function validateCustomUsagePeriod(
  period: CustomUsagePeriod,
  now = new Date(),
): UsagePeriodInputError | null {
  if (period.unit === "dates") {
    if (!isDay(period.start) || !isDay(period.end)) return { kind: "dates-required" };
    if (period.start > period.end) return { kind: "date-order" };
    if (period.end > makeWindow(1, now).untilDay) return { kind: "date-future" };
    return makeCustomUsageWindow(period, now) ? null : { kind: "date-range" };
  }
  const max = period.unit === "hours" ? MAX_USAGE_HOURS : MAX_USAGE_DAYS;
  if (!Number.isInteger(period.amount) || period.amount < 1 || period.amount > max) {
    return { kind: "range", max };
  }
  return makeCustomUsageWindow(period, now) ? null : { kind: "range", max };
}
