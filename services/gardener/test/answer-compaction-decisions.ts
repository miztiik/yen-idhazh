/** What does the TypeScript build answer for each case of the compaction decisions grid, as the same JSON the Python Gardener answers? */
import { CompactEntrySchema, CompactionPolicySchema, StepChoiceSchema } from "@idhazh/common-contracts";
import type { CompactionPolicy } from "@idhazh/common-contracts";
import { serializeCompactIndex } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { buildCompactIndex } from "../src/build-compact-index";
import { chooseCompactionPeriods } from "../src/choose-compaction-periods";
import { chooseFirstRunMonths } from "../src/choose-first-run-months";
import { classifyRawDays } from "../src/classify-raw-days";
import { createDownloadOverBudgetData } from "../src/create-download-over-budget-data";
import { createPeriodsTaken } from "../src/create-compaction-pass";
import { decideYearlyExpiry } from "../src/decide-yearly-expiry";
import { isServedCompactionPolicy } from "../src/declare-served-compaction-policy";
import type { ServedCompactionPolicy } from "../src/declare-served-compaction-policy";
import { fitPeriodsToBudgets } from "../src/fit-periods-to-budgets";
import type { Budgets } from "../src/fit-periods-to-budgets";
import { nameIdleOutcome } from "../src/name-idle-outcome";
import { pickDays, pickMonths, pickYears } from "../src/plan-index-rebuild";
import { workOutMarks } from "../src/work-out-marks";

// The cases are the Python test's, read strictly: a key the grid adds and this build does not read is refused here
// and not ignored, so the two sides cannot answer different questions.
const Range = z.tuple([z.string(), z.string()]).nullable();
const Stamps = z.array(z.string());
const Marks = z.strictObject({ daily: z.string().nullable(), monthly: z.string().nullable(), yearly: z.string().nullable() });
const Entries = z.array(z.record(z.string(), z.json()));
const Policy = z.record(z.string(), z.json());
const Held = z.strictObject({ daily: Entries, monthly: Entries, yearly: Entries });

export const GridSchema = z.strictObject({
  marks: z.array(z.strictObject({ id: z.string(), daily: Stamps, monthly: Stamps, yearly: Stamps, expired_through: z.string().nullable() })),
  choose: z.array(z.strictObject({
    id: z.string(), policy: Policy, today: z.string(), operator_range: Range, daily: Stamps, monthly: Stamps, yearly: Stamps, raw_days: Stamps,
    expired_through: z.string().nullable(), marks: Marks.nullable(),
  })),
  first_run_months: z.array(z.strictObject({ id: z.string(), policy: Policy, today: z.string(), operator_range: Range, daily_mark: z.string().nullable() })),
  idle: z.array(z.strictObject({
    id: z.string(), operator_range: Range, drops: z.string().nullable(), years: z.string().nullable(), months: z.string(), days: z.string(),
  })),
  expiry: z.array(z.strictObject({ id: z.string(), policy: Policy, today: z.string(), years: Stamps, operator_range: Range })),
  rebuild: z.array(z.strictObject({
    id: z.string(), policy: Policy, today: z.string(), operator_range: Range, first_ledger_year: z.string(), marks: Marks,
  })),
  classify: z.array(z.strictObject({ id: z.string(), raw_days: Stamps, marks: Marks, monthly: Stamps, yearly: Stamps })),
  fit: z.array(z.strictObject({
    id: z.string(), budget: z.int().nullable(), folders: z.record(z.string(), z.array(z.int())), fetched_before: Stamps,
    periods: z.array(z.strictObject({ id: z.string(), folders: Stamps })),
  })),
  index: z.array(z.strictObject({ id: z.string(), period: z.enum(["daily", "monthly", "yearly"]), entries: Entries, expired_through: z.string().nullable() })),
  taken: z.array(z.strictObject({
    id: z.string(), before: Held, after: Held, expired_years: Stamps, set_aside_paths: Stamps, marks: Marks,
  })),
});
export type Grid = z.infer<typeof GridSchema>;

// A call that raises is the answer `{"refused": true}`, so a case both sides refuse agrees.
const REFUSED = { refused: true } as const;
function attempt<T>(run: () => T): T | typeof REFUSED {
  try {
    return run();
  } catch {
    return REFUSED;
  }
}

const declarations = new Map<string, CompactionPolicy>();
function declared(raw: Record<string, unknown>): CompactionPolicy {
  const key = JSON.stringify(raw);
  const held = declarations.get(key) ?? CompactionPolicySchema.parse(raw);
  declarations.set(key, held);
  return held;
}

function served(raw: Record<string, unknown>): ServedCompactionPolicy {
  const policy = declared(raw);
  if (!isServedCompactionPolicy(policy)) throw new Error("the grid holds a declaration whose monthly window drops months");
  return policy;
}

const LEDGER = "visual-prunes";
const NO_BUDGET: Budgets = { bytes: null, time: null, maxCells: null };

function entriesOf(group: z.infer<typeof Held>) {
  const held = (entries: z.infer<typeof Entries>) => new Map(entries.map(raw => { const entry = CompactEntrySchema.parse(raw); return [entry.covers, entry] as const; }));
  return { daily: held(group.daily), monthly: held(group.monthly), yearly: held(group.yearly) };
}

function answerFit(item: Grid["fit"][number]) {
  const files = new Map(Object.entries(item.folders).map(([name, sizes]) => [name, new Map(sizes.map((size, index) => [`${name}/${index}.parquet`, size] as const))] as const));
  const fetched = new Map(item.fetched_before.flatMap(name => [...(files.get(name) ?? [])]));
  const spent = [...fetched.values()].reduce((sum, size) => sum + size, 0);
  const budgets: Budgets = item.budget === null ? NO_BUDGET : { ...NO_BUDGET, bytes: { room: item.budget - spent, whole: item.budget } };
  const folders = new Map(item.periods.map(period => [period.id, period.folders] as const));
  const needsOf = (period: string) => ({
    lacking: new Map((folders.get(period) ?? []).flatMap(name => [...(files.get(name) ?? [])]).filter(([path]) => !fetched.has(path))), cost: null,
  });
  const { fits, over } = fitPeriodsToBudgets(item.periods.map(period => period.id), needsOf, budgets);
  if (over === null) return { fits, over: null };
  const { severity, ...event } = createDownloadOverBudgetData(LEDGER, over);
  return { fits, over: { because: over.stop.because, resume_from: over.stop.resume_from, fault: over.stop.fault, severity, event } };
}

function answerExpiry(item: Grid["expiry"][number]) {
  const decision = decideYearlyExpiry({ policy: declared(item.policy), today: item.today, indexedYears: item.years, operatorRange: item.operator_range });
  if (decision.kind === "keeps-every-year") return { event_years: null, stops: [], expired_years: [] };
  if (decision.kind === "refused") return { event_years: null, stops: [decision.stop], expired_years: [] };
  return { event_years: decision.years, stops: decision.stop === null ? [] : [decision.stop], expired_years: decision.years };
}

/** Every case's answer, family by family, in the order the cases came. */
export function answerCompactionDecisions(grid: Grid) {
  const marksOf = (item: { daily: string[]; monthly: string[]; yearly: string[]; expired_through: string | null }) =>
    workOutMarks({ daily: item.daily, monthly: item.monthly, yearly: item.yearly }, item.expired_through);
  const step = (start: string) => StepChoiceSchema.parse({ start });
  return {
    marks: grid.marks.map(item => attempt(() => marksOf(item))),
    choose: grid.choose.map(item => attempt(() => {
      const marks = item.marks ?? marksOf(item);
      const chosen = chooseCompactionPeriods({
        ledger: LEDGER, policy: served(item.policy), today: item.today, operatorRange: item.operator_range, marks,
        indexed: { daily: item.daily, monthly: item.monthly }, rawDays: item.raw_days,
      });
      return { marks, chosen, idle: nameIdleOutcome(chosen) };
    })),
    first_run_months: grid.first_run_months.map(item => attempt(() => chooseFirstRunMonths({
      policy: declared(item.policy), today: item.today, dailyMark: item.daily_mark, operatorRange: item.operator_range,
    }))),
    idle: grid.idle.map(item => nameIdleOutcome({
      operator_range: item.operator_range, drops: item.drops === null ? null : step(item.drops), years: item.years === null ? null : step(item.years),
      months: step(item.months), days: step(item.days),
    })),
    expiry: grid.expiry.map(item => attempt(() => answerExpiry(item))),
    rebuild: grid.rebuild.map(item => {
      const input = { today: item.today, firstLedgerYear: item.first_ledger_year, marks: item.marks, operatorRange: item.operator_range };
      return {
        years: attempt(() => pickYears({ ...input, policy: served(item.policy) })),
        months: attempt(() => pickMonths({ ...input, policy: served(item.policy) })),
        days: attempt(() => pickDays({ ...input, policy: served(item.policy) })),
      };
    }),
    classify: grid.classify.map(item => attempt(() => classifyRawDays({
      rawDays: item.raw_days, marks: item.marks, monthlyEntries: new Set(item.monthly), yearlyEntries: new Set(item.yearly),
    }))),
    fit: grid.fit.map(item => attempt(() => answerFit(item))),
    index: grid.index.map(item => attempt(() => ({
      json: Buffer.from(serializeCompactIndex(buildCompactIndex({
        ledger: LEDGER, period: item.period, entries: item.entries.map(raw => CompactEntrySchema.parse(raw)), expiredThrough: item.expired_through,
      }))).toString("ascii"),
    }))),
    taken: grid.taken.map(item => attempt(() => createPeriodsTaken({
      before: entriesOf(item.before), after: entriesOf(item.after), expiredYears: item.expired_years, setAsidePaths: item.set_aside_paths, marks: item.marks,
    }))),
  };
}
