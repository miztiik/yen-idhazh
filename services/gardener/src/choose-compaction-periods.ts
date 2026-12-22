/** Which periods may each step of a compaction take on this wake, from the ledger's marks, the wake's UTC day and the declaration? */
import { GITHUB_RERUN_DAYS } from "@idhazh/common-contracts";
import type { GardenerEventData, StartReason, StepChoice } from "@idhazh/common-contracts";
import { chooseFirstRunMonths } from "./choose-first-run-months";
import { newestEligibleMonth, newestEligibleYear } from "./decide-period-eligibility";
import type { ServedCompactionPolicy } from "./declare-served-compaction-policy";
import { newestDueDay } from "./name-newest-due-day";
import { addUtcDays, dayBounds, shiftMonth, shiftYear, startOfUtcDay } from "./name-utc-periods";
import { oldestOf } from "./pick-period-stamps";
import { spanPeriods } from "./span-periods";
import type { PeriodMarks } from "./work-out-marks";

// What the pass logs as one event, less the severity the writer of the event gives it. `drops` and `keep_line` are
// null always: the monthly window of a served declaration keeps every month.
export type PeriodsChosen = Omit<GardenerEventData<"PeriodsChosen">, "severity">;

export type ChoosePeriodsInput = Readonly<{
  ledger: PeriodsChosen["ledger"];
  policy: ServedCompactionPolicy;
  // The wake's UTC day. Every rule counts whole days after a period's own end, from 00:00 UTC on it.
  today: string;
  // The first and last UTC month a person named for the run, or null on a scheduled wake.
  operatorRange: readonly [string, string] | null;
  // The marks as the pass holds them: stored and moved forward by the steps, never worked out again here.
  marks: PeriodMarks;
  // The days and the months the daily and the monthly index name, entries with no file included.
  indexed: Readonly<{ daily: Iterable<string>; monthly: Iterable<string> }>;
  // Every UTC day with a raw folder the pass has named so far.
  rawDays: readonly string[];
}>;

const none = (): StepChoice => ({ start: "none", first: null, last: null, stopped_because: null, resume_from: null });

const earlier = (left: string, right: string): string => (left < right ? left : right);

// The first and last UTC year a range of months holds whole, January to December. A range that holds no whole year
// gives a pair that runs backward, which the span reads as holding no period.
function wholeYears(first: string, last: string): [string, string] {
  const start = first.endsWith("-01") ? first.slice(0, 4) : shiftYear(first.slice(0, 4), 1);
  const end = last.endsWith("-12") ? last.slice(0, 4) : shiftYear(last.slice(0, 4), -1);
  return [start, end];
}

// The newest month whose last day the daily mark has reached, or null with no mark.
function reachedMonth(dailyMark: string | null): string | null {
  if (dailyMark === null) return null;
  const month = dailyMark.slice(0, 7);
  return dailyMark === dayBounds(month, month)[1] ? month : shiftMonth(month, -1);
}

// The years after the yearly mark; with no mark, from the year of the oldest month indexed; none where the declaration packs no year.
function chooseYears(input: ChoosePeriodsInput, newestPackable: string | null): StepChoice | null {
  const { policy, marks, operatorRange } = input;
  if (newestPackable === null) return null;
  const oldestMonth = oldestOf(input.indexed.monthly);
  let start: string;
  let why: StartReason;
  if (marks.yearly !== null) {
    start = shiftYear(marks.yearly, 1);
    why = "mark";
  } else if (oldestMonth !== null) {
    start = oldestMonth.slice(0, 4);
    why = "oldest-indexed";
  } else {
    return none();
  }
  // A year is ready once the monthly mark is strictly past its December, so its next January is closed too.
  const past = marks.monthly === null ? null : shiftYear(marks.monthly.slice(0, 4), -1);
  return spanPeriods({
    start, why, ready: past === null ? null : earlier(past, newestPackable),
    bounds: operatorRange === null ? null : wholeYears(operatorRange[0], operatorRange[1]), cap: policy.max_periods_per_run, after: shiftYear,
  });
}

// The months after the monthly mark; with no mark, from the oldest month the daily index names. A month is ready once the daily mark has reached its last day.
function chooseMonths(input: ChoosePeriodsInput, newestClosable: string): StepChoice {
  const { policy, marks, operatorRange } = input;
  const oldestDay = oldestOf(input.indexed.daily);
  let start: string;
  let why: StartReason;
  if (marks.monthly !== null) {
    start = shiftMonth(marks.monthly, 1);
    why = "mark";
  } else if (oldestDay !== null) {
    start = oldestDay.slice(0, 7);
    why = "oldest-indexed";
  } else {
    return none();
  }
  const reached = reachedMonth(marks.daily);
  return spanPeriods({
    start, why, ready: reached === null ? null : earlier(reached, newestClosable), bounds: operatorRange, cap: policy.max_periods_per_run, after: shiftMonth,
  });
}

// The days after the daily mark; with no mark, a first run starts at the oldest raw day in the months it looks back over.
function chooseDays(input: ChoosePeriodsInput, newestDue: string): StepChoice {
  const { policy, today, marks, operatorRange } = input;
  let start: string;
  let why: StartReason;
  if (marks.daily !== null) {
    start = addUtcDays(marks.daily, 1);
    why = "mark";
  } else {
    const looked = new Set(chooseFirstRunMonths({ policy, today, dailyMark: marks.daily, operatorRange }));
    const oldestRaw = oldestOf(input.rawDays.filter(day => looked.has(day.slice(0, 7))));
    if (oldestRaw === null) return none();
    start = oldestRaw;
    why = "oldest-raw-day";
  }
  return spanPeriods({
    start, why, ready: newestDue, bounds: operatorRange === null ? null : dayBounds(operatorRange[0], operatorRange[1]), cap: policy.max_periods_per_run,
    after: addUtcDays,
  });
}

// The packed days whose raw folders the day step names, because a GitHub re-run may still write into them: from
// `GITHUB_RERUN_DAYS` days before the wake to the daily mark, and inside a person's range when one is named.
function rerunSpanOf(input: ChoosePeriodsInput): [string, string] | null {
  const { today, marks, operatorRange } = input;
  if (marks.daily === null) return null;
  let first = addUtcDays(today, -GITHUB_RERUN_DAYS);
  let last = marks.daily;
  if (operatorRange !== null) {
    const [lowest, highest] = dayBounds(operatorRange[0], operatorRange[1]);
    first = lowest;
    last = earlier(last, highest);
  }
  return first <= last ? [first, last] : null;
}

/** Every step's periods for this wake. Opens no file and lists nothing; a step then takes only those whose files fit what is left of the shard's budget. */
export function chooseCompactionPeriods(input: ChoosePeriodsInput): PeriodsChosen {
  const { ledger, policy, today, marks, operatorRange } = input;
  const now = startOfUtcDay(today);
  const newestPackable = policy.monthly_keep_days === null ? null : newestEligibleYear({ now, afterDays: policy.monthly_keep_days });
  const newestClosable = newestEligibleMonth({ now, afterDays: policy.daily_keep_days });
  const newestDue = newestDueDay(policy, today);
  return {
    ledger,
    daily_mark: marks.daily,
    monthly_mark: marks.monthly,
    yearly_mark: marks.yearly,
    newest_eligible_day: newestDue,
    newest_closable_month: newestClosable,
    keep_line: null,
    newest_packable_year: newestPackable,
    cap: policy.max_periods_per_run,
    operator_range: operatorRange === null ? null : [operatorRange[0], operatorRange[1]],
    month_deletes_dry_run: policy.month_deletes_dry_run,
    drops: null,
    years: chooseYears(input, newestPackable),
    months: chooseMonths(input, newestClosable),
    days: chooseDays(input, newestDue),
    rerun_span: rerunSpanOf(input),
  };
}
