import type { UsageSummaryInput } from "@t3tools/contracts/usage";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { part, plural, T, useGT, useLocale } from "gt-react";
import { CalendarRangeIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  MAX_USAGE_DAYS,
  MAX_USAGE_HOURS,
  makeCustomUsageWindow,
  type CustomUsagePeriod,
} from "./usagePeriod";
import { validateCustomUsagePeriod, type UsagePeriodInputError } from "./usagePeriodValidation";

export function UsagePeriodPicker({
  period,
  window,
  onSelect,
}: {
  readonly period: CustomUsagePeriod | undefined;
  readonly window: UsageSummaryInput;
  readonly onSelect: (period: CustomUsagePeriod, window: UsageSummaryInput) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  let label = gt`Custom range`;
  if (period?.unit === "dates") {
    label = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).formatRange(
      new Date(`${period.start}T00:00:00Z`),
      new Date(`${period.end}T00:00:00Z`),
    );
  } else if (period !== undefined) {
    const count = period.amount;
    label =
      period.unit === "hours"
        ? gt`${plural({ count }, { one: part`Past ${{ count }} hour`, other: part`Past ${{ count }} hours` })}`
        : gt`${plural({ count }, { one: part`Past ${{ count }} day`, other: part`Past ${{ count }} days` })}`;
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={gt`Custom range`}
        aria-description={period ? label : undefined}
        title={label}
        render={<Button variant={period ? "secondary" : "ghost"} size="sm" />}
      >
        <CalendarRangeIcon aria-hidden />
        <span className="hidden max-w-36 truncate @4xl/usage-header:inline">{label}</span>
      </PopoverTrigger>
      <PopoverPopup width="md" align="end">
        <PopoverTitle>
          <T>Custom range</T>
        </PopoverTitle>
        {open && (
          <UsagePeriodForm
            period={period}
            window={window}
            onApply={(next, nextWindow) => {
              onSelect(next, nextWindow);
              setOpen(false);
            }}
          />
        )}
      </PopoverPopup>
    </Popover>
  );
}

function UsagePeriodForm({
  period,
  window,
  onApply,
}: {
  readonly period: CustomUsagePeriod | undefined;
  readonly window: UsageSummaryInput;
  readonly onApply: (period: CustomUsagePeriod, window: UsageSummaryInput) => void;
}) {
  const gt = useGT();
  const [unit, setUnit] = useState<CustomUsagePeriod["unit"]>(period?.unit ?? "days");
  const [amount, setAmount] = useState(String(period && "amount" in period ? period.amount : 14));
  const [start, setStart] = useState(period?.unit === "dates" ? period.start : window.sinceDay);
  const [end, setEnd] = useState(period?.unit === "dates" ? period.end : window.untilDay);
  const [error, setError] = useState<UsagePeriodInputError | null>(null);
  const today = makeWindow(1).untilDay;
  const max = unit === "hours" ? MAX_USAGE_HOURS : MAX_USAGE_DAYS;

  return (
    <form
      className="mt-2 space-y-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const next = unit === "dates" ? { unit, start, end } : { unit, amount: Number(amount) };
        const nextWindow = makeCustomUsageWindow(next);
        if (!nextWindow) {
          setError(validateCustomUsagePeriod(next) ?? { kind: "range", max });
          return;
        }
        setError(null);
        onApply(next, nextWindow);
      }}
    >
      <Select
        value={unit}
        onValueChange={(value) => {
          if (value === "hours" || value === "days" || value === "dates") setUnit(value);
          setError(null);
        }}
      >
        <SelectTrigger aria-label={gt`Range type`} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          <SelectItem value="hours">
            <T>Past hours</T>
          </SelectItem>
          <SelectItem value="days">
            <T>Past days</T>
          </SelectItem>
          <SelectItem value="dates">
            <T>Date range</T>
          </SelectItem>
        </SelectPopup>
      </Select>
      {unit === "dates" ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-xs">
            <T>Start date</T>
            <Input
              type="date"
              max={end || today}
              value={start}
              onValueChange={(value) => {
                setStart(value);
                setError(null);
              }}
              aria-invalid={error !== null && error.kind !== "range"}
              required
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs">
            <T>End date</T>
            <Input
              type="date"
              min={start || undefined}
              max={today}
              value={end}
              onValueChange={(value) => {
                setEnd(value);
                setError(null);
              }}
              aria-invalid={error !== null && error.kind !== "range"}
              required
            />
          </label>
        </div>
      ) : (
        <label className="flex flex-col gap-1 text-xs">
          {unit === "hours" ? <T>Hours</T> : <T>Days</T>}
          <Input
            type="number"
            min={1}
            max={max}
            step={1}
            value={amount}
            onValueChange={(value) => {
              setAmount(value);
              setError(null);
            }}
            aria-invalid={error !== null}
            required
          />
        </label>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error.kind === "range"
            ? gt`Enter a whole number from 1 to ${{ max: error.max }}.`
            : error.kind === "dates-required"
              ? gt`Select both a start date and an end date.`
              : error.kind === "date-order"
                ? gt`The start date must be on or before the end date.`
                : error.kind === "date-future"
                  ? gt`The end date must be today or earlier.`
                  : gt`Select a date range of up to ${{ max: MAX_USAGE_DAYS }} days.`}
        </p>
      )}
      <div className="flex justify-end">
        <Button type="submit" size="sm">
          <T>Apply range</T>
        </Button>
      </div>
    </form>
  );
}
