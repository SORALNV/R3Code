import { UsageDay, type UsageSummaryInput } from "@t3tools/contracts/usage";
import { formatUsageDay, makeWindow } from "@t3tools/shared/usageFormat";
import * as Schema from "effect/Schema";

// Keep the daily chart and request bounded even when dates are entered manually.
export const MAX_USAGE_DAYS = 3_660;
export const MAX_USAGE_HOURS = 24;

export const CustomUsagePeriodSchema = Schema.Union([
  Schema.Struct({
    unit: Schema.Literals(["hours", "days"]),
    amount: Schema.Int,
  }),
  Schema.Struct({
    unit: Schema.Literal("dates"),
    start: Schema.String,
    end: Schema.String,
  }),
]);
export type CustomUsagePeriod = typeof CustomUsagePeriodSchema.Type;

const DAY_MS = 86_400_000;

function dayTimestamp(day: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NaN;
  const stamp = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === day ? stamp : NaN;
}

export function makeCustomUsageWindow(
  period: CustomUsagePeriod,
  now = new Date(),
): UsageSummaryInput | null {
  if (period.unit === "dates") {
    const today = makeWindow(1, now);
    const start = dayTimestamp(period.start);
    const end = dayTimestamp(period.end);
    const days = (end - start) / DAY_MS + 1;
    if (!(days >= 1 && days <= MAX_USAGE_DAYS) || period.end > today.untilDay) return null;
    return {
      ...today,
      sinceDay: UsageDay.make(period.start),
      untilDay: UsageDay.make(period.end),
    };
  }

  const { amount, unit } = period;
  const max = unit === "hours" ? MAX_USAGE_HOURS : MAX_USAGE_DAYS;
  if (!Number.isInteger(amount) || amount < 1 || amount > max) return null;
  if (unit === "days") return makeWindow(amount, now);

  const window = makeWindow(1, now, "hour");
  const since = new Date(Date.parse(window.untilTime!) - amount * 3_600_000);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: window.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return {
    ...window,
    sinceDay: UsageDay.make(formatUsageDay(formatter, since)),
    sinceTime: since.toISOString(),
  };
}
