/** Do the Gardener's event payloads admit what a task says and refuse text, unknown keys and contradictions? */
import { expect, test } from "bun:test";
import type { z } from "zod";
import {
  CodePlaceSchema, DownloadOverBudgetDataSchema, ErrorTypeSchema, GARDENER_EVENT_DATA_SCHEMAS, GARDENER_EVENT_TYPES, MAX_STALE_PATHS_NAMED,
  PeriodRefusalReasonSchema, PeriodRefusedDataSchema, PeriodsChosenDataSchema, ShardPublishedDataSchema, StepChoiceSchema,
  TaskFinishedDataSchema, createCloudEvent, createRootContext, readCloudEvent,
} from "../src/index";
import type { GardenerCloudEvent, GardenerEventName } from "../src/index";

type Issue = { code: string; path: PropertyKey[] };
function issuesOf(schema: z.ZodType, value: unknown): Issue[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map(({ code, path }) => ({ code, path }));
}

const severity = "info";
const periods = {
  days_packed: ["2026-09-20"], days_retaken: [], months_closed: [], years_packed: [], years_expired: [],
  months_dropped: [], raw_days_dropped: [], empty_periods: [], lost_days: [], set_aside_paths: [],
  daily_mark: "2026-09-20", monthly_mark: null, yearly_mark: null,
};
const finished = {
  severity, task: "compact-gardener", outcome: "done", dry_run: false, seen: 3, selected: 3, taken: [],
  written: ["state/compact/gardener/daily/2026/09/20.parquet"], bytes_freed: 0, stopped_because: "exhausted",
  recovered: [], next: "nothing is left for this wake", duration_ms: 12, periods,
};
const chosen = {
  severity, ledger: "gardener", daily_mark: "2026-09-20", monthly_mark: "2026-07", yearly_mark: null,
  newest_eligible_day: "2026-10-06", newest_closable_month: "2026-08", keep_line: null, newest_packable_year: null,
  cap: 8, operator_range: null, month_deletes_dry_run: false, drops: null, years: null,
  months: { start: "mark", first: "2026-08", last: "2026-08" },
  days: { start: "mark", first: "2026-09-21", last: "2026-10-06" }, rerun_span: null,
};
const published = {
  severity, shard: 0, run_id: "2026-10-08-18012345678", attempt: 1, tasks: ["old-days"], failed_tasks: [],
  landing: "landed", push_try: 1, push_tries: 6, record: "state/raw/gardener/2026/10/08/0b6f8a52.parquet",
  max_downloaded_mb: 128, exit_code: 0, means: "every task ran and the commit landed",
};
const overBudget = {
  severity: "warning", ledger: "gardener", resume_from: "2026-08", needed_bytes: 900, room_bytes: 100,
  max_downloaded_mb: 128, stopped_because: "ceiling",
};

// One representative payload per event, and one cell that makes it wrong.
const events: Record<GardenerEventName, { valid: object; bad: [object, PropertyKey[]] }> = {
  TaskPlanned: {
    valid: {
      severity, task: "old-days", kind: "retention", shard: 0, run_id: "2026-10-07-1", attempt: 1, today: "2026-10-07",
      operator_range: null, declared: { dry_run: true, max_deletes_per_run: null }, absent: [],
    },
    bad: [{ kind: "traces" }, ["kind"]],
  },
  PeriodsChosen: { valid: chosen, bad: [{ cap: 0 }, ["cap"]] },
  TaskFinished: { valid: finished, bad: [{ outcome: "finished" }, ["outcome"]] },
  ShardPublished: { valid: published, bad: [{ push_tries: 0 }, ["push_tries"]] },
  ShardOverDownloadBudget: {
    valid: { severity: "error", shard: 0, downloaded_bytes: 2_000_000, max_downloaded_mb: 1, heaviest_folders: [{ folder: "state/big", bytes: 2_000_000 }] },
    bad: [{ heaviest_folders: [] }, ["heaviest_folders"]],
  },
  WindowChosen: {
    valid: { severity, collection: "workflow-runs", since: null, until: "2026-08-28", ceiling: 50, dry_run: true, mark: "2026-08-24" },
    bad: [{ ceiling: -1 }, ["ceiling"]],
  },
  MemberOutOfOrder: {
    valid: { severity, collection: "workflow-runs", day: "2026-08-20", after: "2026-08-24" },
    bad: [{ day: "2026-8-20" }, ["day"]],
  },
  PageOutOfOrder: { valid: { severity, collection: "workflow-runs", page: 2 }, bad: [{ page: 0 }, ["page"]] },
  PageCountChanged: {
    valid: { severity, collection: "workflow-runs", page: 2, counted: 140, expected: 150 },
    bad: [{ collection: "" }, ["collection"]],
  },
  ListEndMissing: {
    valid: { severity, collection: "workflow-runs", page: 3, first_count: 214 },
    bad: [{ first_count: 1.5 }, ["first_count"]],
  },
  ExpiredYearsChosen: {
    valid: { severity, ledger: "gardener", years: ["2023", "2024"] },
    bad: [{ years: ["2023-01"] }, ["years", 0]],
  },
  PeriodRefused: {
    valid: { severity: "warning", ledger: "gardener", step: "pack-days", period: "2026-09-21", fault: "packed-file-unreadable", ledger_fault: "file-missing" },
    bad: [{ step: "pack-everything" }, ["step"]],
  },
  DownloadOverBudget: { valid: overBudget, bad: [{ resume_from: "a b" }, ["resume_from"]] },
  LedgerFaultMet: {
    valid: { severity, ledger: "gardener", step: "drop-months", period: "2026-02", ledger_fault: "file-missing" },
    bad: [{ ledger_fault: "gone" }, ["ledger_fault"]],
  },
  RawFileSkipped: { valid: { severity: "warning", path: "state/raw/gardener/notes.txt" }, bad: [{ path: "" }, ["path"]] },
};

test("each event admits one representative payload, fills its defaults, and refuses the cell that makes it wrong", () => {
  for (const name of Object.keys(events) as GardenerEventName[]) {
    const { valid, bad: [patch, path] } = events[name];
    const schema = GARDENER_EVENT_DATA_SCHEMAS[name];
    expect(issuesOf(schema, valid), name).toEqual([]);
    expect(issuesOf(schema, { ...valid, ...patch }).some(issue => issue.path.join(".") === path.join(".")), name).toBe(true);
    expect(issuesOf(schema, { ...valid, spare: 1 }), name).toEqual([{ code: "unrecognized_keys", path: [] }]);
    const { severity: _omitted, ...withoutSeverity } = valid as { severity: string };
    expect(issuesOf(schema, withoutSeverity), name).toEqual([{ code: "invalid_value", path: ["severity"] }]);
    expect(issuesOf(schema, { ...valid, severity: "debug" }), name).toEqual([{ code: "invalid_value", path: ["severity"] }]);
  }
});

test("an event whose nullable cells are left out reads them as null, and a required one left out is refused", () => {
  expect(TaskFinishedDataSchema.parse(finished)).toMatchObject({
    collection: null, resume_from: null, handled_through: null, fault: null, error: null, where: null, pages_read: null,
  });
  expect(ShardPublishedDataSchema.parse(published)).toMatchObject({
    stopped_because: null, stale_paths: [], stale_count: 0, downloaded_bytes: null, over_budget: false, error: null, where: null,
  });
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, daily_mark: undefined })).toEqual([{ code: "invalid_type", path: ["daily_mark"] }]);
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, recovered: undefined })).toEqual([{ code: "invalid_type", path: ["recovered"] }]);
});

test("an event keeps the fields a Python line named, and the log level moves to severity", () => {
  for (const name of Object.keys(events) as GardenerEventName[]) {
    const keys = Object.keys(GARDENER_EVENT_DATA_SCHEMAS[name].shape);
    expect(keys[0], name).toBe("severity");
    for (const moved of ["event", "at", "level", "time", "type", "version"]) expect(keys, name).not.toContain(moved);
  }
});

test("a finished task carries what a compaction took period by period, and text it did not read never fits", () => {
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, periods: { ...periods, days_packed: ["2026-9-20"] } }))
    .toEqual([{ code: "invalid_format", path: ["periods", "days_packed", 0] }]);
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, periods: { ...periods, spare: [] } })).toEqual([{ code: "unrecognized_keys", path: ["periods"] }]);
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, collection: "workflow-runs", taken: ["32869125768"], periods: null })).toEqual([]);
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, collection: "workflow-caches" })).toEqual([{ code: "invalid_value", path: ["collection"] }]);
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, resume_from: "see /etc/passwd now" })).toEqual([{ code: "invalid_format", path: ["resume_from"] }]);
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, error: "KeyError: 'secret row'" })).toEqual([{ code: "invalid_format", path: ["error"] }]);
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, where: "the row said: drop table" })).toEqual([{ code: "invalid_format", path: ["where"] }]);
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, next: "" })).toEqual([{ code: "too_small", path: ["next"] }]);
  const recovered = [{ note: "set-aside", subject: "2026-09-22" }];
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, recovered })).toEqual([]);
  expect(issuesOf(TaskFinishedDataSchema, { ...finished, recovered: [{ note: "set-aside", subject: "../x" }] })).toEqual([{ code: "invalid_format", path: ["recovered", 0, "subject"] }]);
});

test("a counted or named value from outside is taken as given, so logging cannot stop a pass", () => {
  const raw = { severity: "warning", path: "state/raw/gardener/two words.txt" };
  expect(issuesOf(GARDENER_EVENT_DATA_SCHEMAS.RawFileSkipped, raw)).toEqual([]);
  const counts = { severity: "warning", collection: "workflow-runs", page: 2, counted: -4, expected: 99999999 };
  expect(issuesOf(GARDENER_EVENT_DATA_SCHEMAS.PageCountChanged, counts)).toEqual([]);
});

test("a step span has two ends and runs forward, and a stop names where the step resumes", () => {
  const step = { start: "mark", first: "2026-09-21", last: "2026-10-06" };
  expect(issuesOf(StepChoiceSchema, step)).toEqual([]);
  expect(StepChoiceSchema.parse({ start: "none" })).toEqual({ start: "none", first: null, last: null, stopped_because: null, resume_from: null });
  expect(issuesOf(StepChoiceSchema, { start: "mark", first: "2026-09-21" })).toEqual([{ code: "custom", path: ["first"] }]);
  expect(issuesOf(StepChoiceSchema, { ...step, first: "2026-10-07" })).toEqual([{ code: "custom", path: ["last"] }]);
  expect(issuesOf(StepChoiceSchema, { ...step, stopped_because: "ceiling" })).toEqual([{ code: "custom", path: ["resume_from"] }]);
  expect(issuesOf(StepChoiceSchema, { ...step, resume_from: "2026-10-07" })).toEqual([{ code: "custom", path: ["resume_from"] }]);
  expect(issuesOf(StepChoiceSchema, { ...step, stopped_because: "ceiling", resume_from: "2026-10-07" })).toEqual([]);
  for (const stopped_because of ["exhausted", "failed"]) {
    expect(issuesOf(StepChoiceSchema, { ...step, stopped_because, resume_from: "2026-10-07" })).toEqual([{ code: "custom", path: ["stopped_because"] }]);
  }
  expect(issuesOf(StepChoiceSchema, { start: "keep-line", stopped_because: "ceiling", resume_from: "2026-10-07" })).toEqual([{ code: "custom", path: ["first"] }]);
  expect(issuesOf(StepChoiceSchema, { ...step, stopped_because: "deferred", resume_from: "2026-10-07" })).toEqual([{ code: "custom", path: ["first"] }]);
  expect(issuesOf(StepChoiceSchema, { start: "operator-range", stopped_because: "deferred", resume_from: "2026-10-07" })).toEqual([]);
});

test("a compaction's choice pairs its year and keep lines with their choices, and each step chooses its own grain", () => {
  const yearly = { start: "oldest-indexed", first: "2024", last: "2025" };
  const dropping = { start: "oldest-indexed", first: "2025-01", last: "2025-02" };
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, newest_packable_year: "2025", years: yearly })).toEqual([]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, newest_packable_year: "2025" })).toEqual([{ code: "custom", path: ["years"] }]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, years: yearly })).toEqual([{ code: "custom", path: ["years"] }]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, keep_line: "2025-03", drops: dropping })).toEqual([]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, keep_line: "2025-03" })).toEqual([{ code: "custom", path: ["drops"] }]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, drops: dropping })).toEqual([{ code: "custom", path: ["drops"] }]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, operator_range: ["2026-08", "2026-07"] })).toEqual([{ code: "custom", path: ["operator_range"] }]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, rerun_span: ["2026-09-20", "2026-09-01"] })).toEqual([{ code: "custom", path: ["rerun_span"] }]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, rerun_span: ["2026-09-01", "2026-09-20"], operator_range: ["2026-07", "2026-08"] })).toEqual([]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, days: { start: "mark", first: "2026-09", last: "2026-10" } })).toEqual([
    { code: "custom", path: ["days", "first"] }, { code: "custom", path: ["days", "last"] },
  ]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, months: { start: "mark", first: "2026-08-01", last: "2026-08-01" } })).toEqual([
    { code: "custom", path: ["months", "first"] }, { code: "custom", path: ["months", "last"] },
  ]);
  const late = { start: "operator-range", stopped_because: "deferred", resume_from: "2026" };
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, newest_packable_year: "2025", years: late })).toEqual([]);
  expect(issuesOf(PeriodsChosenDataSchema, { ...chosen, months: { ...late, resume_from: "2026" } })).toEqual([{ code: "custom", path: ["months", "resume_from"] }]);
});

test("a download over the budget stops at the ceiling or fails", () => {
  expect(issuesOf(DownloadOverBudgetDataSchema, { ...overBudget, stopped_because: "failed" })).toEqual([]);
  for (const stopped_because of ["exhausted", "deferred"]) {
    expect(issuesOf(DownloadOverBudgetDataSchema, { ...overBudget, stopped_because })).toEqual([{ code: "custom", path: ["stopped_because"] }]);
  }
});

const landed = { ...published };
const stale = { ...published, landing: "stale", stale_paths: ["state/a", "state/b"] };
const stopped = { ...published, landing: null, push_try: null, record: null, stopped_because: "check-refused", exit_code: 2 };
const crashed = { ...stopped, stopped_because: "crashed", error: "RangeError", where: "src/run-shard.ts:88" };

test("a shard either came to rest on main or says why it did not", () => {
  for (const shard of [landed, stale, stopped, crashed]) expect(issuesOf(ShardPublishedDataSchema, shard)).toEqual([]);
  expect(issuesOf(ShardPublishedDataSchema, { ...landed, stopped_because: "check-refused" })).toEqual([{ code: "custom", path: ["stopped_because"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...stopped, stopped_because: null })).toEqual([{ code: "custom", path: ["stopped_because"] }]);
});

test("a landing carries the shard's record and the try it came to rest on, within the tries allowed", () => {
  expect(issuesOf(ShardPublishedDataSchema, { ...landed, record: null })).toEqual([{ code: "custom", path: ["record"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...landed, push_try: null })).toEqual([{ code: "custom", path: ["push_try"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...stopped, push_try: 1 })).toEqual([{ code: "custom", path: ["push_try"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...landed, push_try: 7 })).toEqual([{ code: "custom", path: ["push_try"] }]);
});

test("the paths main changed are listed exactly when the shard is stale", () => {
  expect(issuesOf(ShardPublishedDataSchema, { ...stale, stale_paths: [] })).toEqual([{ code: "custom", path: ["stale_paths"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...landed, stale_paths: ["state/a"] })).toEqual([{ code: "custom", path: ["stale_paths"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...stale, stale_paths: ["../a"] })).toEqual([{ code: "invalid_format", path: ["stale_paths", 0] }]);
});

test("a stale shard that counts its paths names the first of them, cut at the bound, and any other shard counts none", () => {
  const paths = (count: number) => Array.from({ length: count }, (_, index) => `state/old/${String(index).padStart(2, "0")}.txt`);
  const counting = (listed: number, counted: number) => ({ ...stale, stale_paths: paths(listed), stale_count: counted });

  expect(issuesOf(ShardPublishedDataSchema, counting(2, 2))).toEqual([]);
  expect(issuesOf(ShardPublishedDataSchema, counting(MAX_STALE_PATHS_NAMED, MAX_STALE_PATHS_NAMED + 5))).toEqual([]);
  expect(issuesOf(ShardPublishedDataSchema, counting(2, 1))).toEqual([{ code: "custom", path: ["stale_count"] }]);
  expect(issuesOf(ShardPublishedDataSchema, counting(2, 5))).toEqual([{ code: "custom", path: ["stale_count"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...landed, stale_count: 3 })).toEqual([{ code: "custom", path: ["stale_count"] }]);
  expect(ShardPublishedDataSchema.safeParse(counting(MAX_STALE_PATHS_NAMED + 1, MAX_STALE_PATHS_NAMED + 1)).success).toBe(false);
  // An event that does not count, as a Python event never did, reads zero and lists every path it names.
  expect(ShardPublishedDataSchema.parse(stale).stale_count).toBe(0);
});

test("an exception's type is named exactly when a listing failed or a crash stopped the shard, and its place only beside it", () => {
  expect(issuesOf(ShardPublishedDataSchema, { ...stopped, error: "RangeError" })).toEqual([{ code: "custom", path: ["error"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...crashed, error: null, where: null })).toEqual([{ code: "custom", path: ["error"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...crashed, stopped_because: "listing-failed" })).toEqual([]);
  expect(issuesOf(ShardPublishedDataSchema, { ...landed, where: "src/run-shard.ts:88" })).toEqual([{ code: "custom", path: ["where"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...crashed, where: "src/run shard.ts:88" })).toEqual([{ code: "invalid_format", path: ["where"] }]);
});

test("a shard over its budget says what it downloaded", () => {
  expect(issuesOf(ShardPublishedDataSchema, { ...landed, over_budget: true })).toEqual([{ code: "custom", path: ["downloaded_bytes"] }]);
  expect(issuesOf(ShardPublishedDataSchema, { ...landed, over_budget: true, downloaded_bytes: 140_000_000 })).toEqual([]);
});

test("an exception is named by its type and where in the code it was raised, in Python or TypeScript, and never by its text", () => {
  for (const place of ["idhazh.gardener.runner:302", "src/read-x.ts:42", "services/gardener/src/read-x.ts:42", "read-x.ts:1", "src/a_b/c-d.e.ts:9"]) {
    expect(CodePlaceSchema.safeParse(place).success, place).toBe(true);
  }
  const refused = [
    "", "runner", "idhazh.gardener.runner", "src/read-x.ts", "src/read-x.ts:", "src/read-x.ts:4a", "src/read-x.ts:42:7",
    "src/read x.ts:42", "src/read-x.ts:42\n", "../src/read-x.ts:42", "/abs/read-x.ts:42", "C:\\src\\read-x.ts:42",
    "src//read-x.ts:42", "src/./read-x.ts:42", "src/.hidden.ts:42", "src/read-x.js:42", "KeyError: boom at src/x.ts:1",
    "src/x.ts:42 boom", `${"a/".repeat(130)}x.ts:1`,
  ];
  for (const place of refused) expect(CodePlaceSchema.safeParse(place).success, place).toBe(false);
  for (const type of ["KeyError", "_Private", "ZodError", "E1"]) expect(ErrorTypeSchema.safeParse(type).success, type).toBe(true);
  for (const type of ["", "Key Error", "KeyError: x", "1Error", "$ZodError", "A".repeat(129)]) {
    expect(ErrorTypeSchema.safeParse(type).success, type).toBe(false);
  }
});

const snake = (name: string) => name.replace(/(?<!^)([A-Z])/g, "_$1").toLowerCase();

test("the type table is closed: one gardener_ type for each event, equal to its name in snake case, with a data schema each", () => {
  const names = Object.keys(GARDENER_EVENT_TYPES);
  expect(names).toHaveLength(15);
  expect(Object.keys(GARDENER_EVENT_DATA_SCHEMAS)).toEqual(names);
  expect(Object.keys(events)).toEqual(names);
  for (const [name, type] of Object.entries(GARDENER_EVENT_TYPES)) expect(type as string).toBe(`gardener_${snake(name)}`);
  expect(new Set(Object.values(GARDENER_EVENT_TYPES)).size).toBe(names.length);
  for (const name of ["PeriodsTaken", "StepChoice", "LoggedText"]) expect(names).not.toContain(name);
});

test("every event schema declares the native events stamp and is read only at the commit that wrote it", () => {
  for (const [name, schema] of Object.entries(GARDENER_EVENT_DATA_SCHEMAS)) {
    const metadata = schema.meta() as { version: string; readCompatibility: string; changelog: { version: string; change: string }[] };
    expect(metadata.version, name).toBe("2026-12-23");
    expect(metadata.readCompatibility.startsWith("current_only"), name).toBe(true);
    expect(metadata.changelog, name).toEqual([
      { version: "2026-12-23", change: "Add the event a shard over its download budget says, naming its heaviest folders." },
      { version: "2026-12-22", change: "Add reason to PeriodRefused, and stale_count to the shard's last event with at most 20 stale paths named." },
      { version: "2026-12-21", change: "Declare the native Gardener task events." },
    ]);
  }
});

test("a refused period names the maintainer's closed word, or none when the Gardener's own code refused it", () => {
  const refused = events.PeriodRefused.valid;
  expect(PeriodRefusedDataSchema.parse(refused)).toMatchObject({ reason: null });
  for (const reason of [null, ...PeriodRefusalReasonSchema.options]) {
    expect(issuesOf(PeriodRefusedDataSchema, { ...refused, reason }), String(reason)).toEqual([]);
  }
  expect(PeriodRefusedDataSchema.parse({ ...refused, reason: "write-too-large" })).toMatchObject({ reason: "write-too-large", error: null });
  // A word is closed: what a file said, or a sentence, never fits where a reason does.
  for (const text of ["unreadable member", "see /etc/passwd now", "", "Unreadable-Member", "the row said: drop table"]) {
    expect(issuesOf(PeriodRefusedDataSchema, { ...refused, reason: text }), text).toEqual([{ code: "invalid_value", path: ["reason"] }]);
  }
});

function taskOf(event: GardenerCloudEvent): string | undefined {
  return event.type === "gardener_task_finished" ? event.data.task : undefined;
}

test("an event travels as a CloudEvents line whose type tells the reader which data it holds", () => {
  const created = createCloudEvent({
    source: "/services/gardener", type: GARDENER_EVENT_TYPES.TaskFinished, context: createRootContext(),
    data: finished, parseData: value => TaskFinishedDataSchema.parse(value),
  });
  const replayed = readCloudEvent(JSON.parse(JSON.stringify(created)), value => TaskFinishedDataSchema.parse(value));
  expect(replayed).toEqual(created);
  expect(replayed.type).toBe("gardener_task_finished");
  expect(taskOf({ ...replayed, type: "gardener_task_finished" })).toBe("compact-gardener");
});
