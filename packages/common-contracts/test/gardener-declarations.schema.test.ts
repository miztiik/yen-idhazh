/** Do the Gardener's config and task declarations admit what the committed files say, and refuse what each rule forbids? */
import { expect, test } from "bun:test";
import type { z } from "zod";
import {
  DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS, DEFAULT_MARK_LOOKBACK_DAYS, DEFAULT_MAX_DOWNLOADED_MB, DEFAULT_MAX_SHARD_MINUTES,
  GITHUB_RERUN_DAYS, GardenerConfigSchema, JANUARY_DAYS, TaskPolicySchema, WindowSchema, lookbackPeriodsOf,
} from "../src/index";

type Issue = { code: string; path: PropertyKey[] };
function issuesOf(schema: z.ZodType, value: unknown): Issue[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map(({ code, path }) => ({ code, path }));
}
// True when the value is refused and every refusal sits under the named key.
function refusedUnder(schema: z.ZodType, value: unknown, key: string): boolean {
  const issues = issuesOf(schema, value);
  return issues.length > 0 && issues.every(issue => issue.path[0] === key);
}
function without(value: Record<string, unknown>, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}

// The config folder is read through the one named list the config itself carries, never by listing it.
const gardenerFolder = new URL("../../../config/gardener/", import.meta.url);
async function readJson(name: string): Promise<unknown> {
  return Bun.file(new URL(name, gardenerFolder)).json();
}

test("the committed config and every declaration it names parse, and together they use all four kinds", async () => {
  const config = GardenerConfigSchema.parse(await readJson("config/idhazh_gardener.json"));
  const kinds = new Set<string>();
  for (const name of config.task_names) {
    kinds.add(TaskPolicySchema.parse(await readJson(`${name}.json`)).kind);
  }
  expect([...kinds].sort()).toEqual(["collection", "compaction", "history", "retention"]);
});

const config = { version: "2026-10-06", task_names: ["seen", "traces"], attempts: 6, shards: 5, first_ledger_year: "2026" };

test("a config fills its three defaults and keeps its version and year as written", () => {
  expect(GardenerConfigSchema.parse(config)).toEqual({
    ...config, max_downloaded_mb: DEFAULT_MAX_DOWNLOADED_MB, max_shard_minutes: DEFAULT_MAX_SHARD_MINUTES,
    github_request_timeout_seconds: DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS,
  });
  expect(GardenerConfigSchema.parse({ ...config, max_downloaded_mb: 64 }).max_downloaded_mb).toBe(64);
  expect(GardenerConfigSchema.parse({ ...config, github_request_timeout_seconds: 45 }).github_request_timeout_seconds).toBe(45);
});

test("a GitHub request timeout is a whole number of seconds, one or more", () => {
  for (const wrong of [0, -1, "slow", 30.5, null]) {
    expect(refusedUnder(GardenerConfigSchema, { ...config, github_request_timeout_seconds: wrong }, "github_request_timeout_seconds")).toBe(true);
  }
});

test("a shard time budget is a whole number of minutes, one or more", () => {
  for (const minutes of [1, 30]) expect(GardenerConfigSchema.parse({ ...config, max_shard_minutes: minutes }).max_shard_minutes).toBe(minutes);
  for (const wrong of [0, -1, "long", 12.5, null]) {
    expect(refusedUnder(GardenerConfigSchema, { ...config, max_shard_minutes: wrong }, "max_shard_minutes")).toBe(true);
  }
});

test("the last shard of a wake needs a try beyond the shards, and a task is named once", () => {
  expect(issuesOf(GardenerConfigSchema, { ...config, attempts: 5 })).toEqual([{ code: "custom", path: ["attempts"] }]);
  expect(issuesOf(GardenerConfigSchema, { ...config, attempts: 4 })).toEqual([{ code: "custom", path: ["attempts"] }]);
  expect(issuesOf(GardenerConfigSchema, { ...config, task_names: ["seen", "seen"] })).toEqual([{ code: "custom", path: ["task_names"] }]);
});

test("a config names its first ledger year in four digits and refuses numbers, zeros and unknown keys", () => {
  expect(issuesOf(GardenerConfigSchema, without(config, "first_ledger_year"))).toEqual([{ code: "invalid_type", path: ["first_ledger_year"] }]);
  expect(issuesOf(GardenerConfigSchema, { ...config, first_ledger_year: "26" })).toEqual([{ code: "invalid_format", path: ["first_ledger_year"] }]);
  expect(issuesOf(GardenerConfigSchema, { ...config, first_ledger_year: 2026 })).toEqual([{ code: "invalid_type", path: ["first_ledger_year"] }]);
  for (const key of ["attempts", "shards", "max_downloaded_mb"]) {
    expect(refusedUnder(GardenerConfigSchema, { ...config, [key]: 0 }, key)).toBe(true);
  }
  expect(issuesOf(GardenerConfigSchema, { ...config, spare: 1 })).toEqual([{ code: "unrecognized_keys", path: [] }]);
});

test("a task name is a slug of at most 64 characters that starts with a letter", () => {
  for (const name of ["seen", "compact-item-health", "a1", "a".repeat(64)]) {
    expect(issuesOf(GardenerConfigSchema, { ...config, task_names: [name] })).toEqual([]);
  }
  for (const name of ["1seen", "Seen", "seen_two", "seen-", "", "a".repeat(65)]) {
    expect(refusedUnder(GardenerConfigSchema, { ...config, task_names: [name] }, "task_names")).toBe(true);
  }
});

test("a config states the day its shape last changed", () => {
  expect(issuesOf(GardenerConfigSchema, without(config, "version"))).toEqual([{ code: "invalid_type", path: ["version"] }]);
  expect(issuesOf(GardenerConfigSchema, { ...config, version: "2026-10-6" })).toEqual([{ code: "invalid_format", path: ["version"] }]);
});

const retention = {
  kind: "retention", lifecycle_status: "active", window: { unit: "days", value: 7 },
  dry_run: false, max_deletes_per_run: 500, owns: ["state/traces"],
};
const collection = {
  kind: "collection", lifecycle_status: "active", window: { unit: "days", value: 30 }, dry_run: true,
  max_deletes_per_run: 50, owns: [], collection: "workflow-artifacts",
};
const compaction = {
  kind: "compaction", lifecycle_status: "active", window: { unit: "forever" }, dry_run: false,
  max_deletes_per_run: null, owns: ["state/raw/gardener", "state/compact/gardener"], ledger: "gardener",
  daily_keep_days: 45, monthly_window: { unit: "months", value: 14 }, month_deletes_dry_run: false,
  monthly_keep_days: null, max_periods_per_run: 8, max_raw_files_per_period: 2000, compact_after_days: 1,
  prune_refusal: null,
};
const history = {
  kind: "history", lifecycle_status: "active", window: { unit: "days", value: 7 }, dry_run: false,
  max_deletes_per_run: null, owns: ["corpus"], every_days: 30, push_attempts: 3, push_retry_delay_seconds: 60,
};
const members = { retention, collection, compaction, history };
const packing = { monthly_window: { unit: "forever" }, monthly_keep_days: 77 };

test("each kind loads its baseline, and the committed shapes of compaction keep their two yearly defaults", () => {
  for (const baseline of Object.values(members)) expect(issuesOf(TaskPolicySchema, baseline)).toEqual([]);
  expect(TaskPolicySchema.parse(retention)).toMatchObject({ reads: [], appends_to: [], lookback: null, series: null });
  expect(TaskPolicySchema.parse(collection)).toMatchObject({ mark_lookback_days: DEFAULT_MARK_LOOKBACK_DAYS });
  expect(TaskPolicySchema.parse(compaction)).toMatchObject({
    state_roots: ["state"], lookback: null, yearly_keep_months: null, yearly_prune_enable: false,
  });
});

test("a declaration that omits its lookback looks back 7 days or 2 months, and one that sets it keeps its own", () => {
  const periods = (declaration: unknown): number => lookbackPeriodsOf(TaskPolicySchema.parse(declaration));
  const months = { unit: "months", value: 14 };
  const forever = { unit: "forever" };
  expect([
    periods(retention), periods({ ...retention, lookback: null }), periods({ ...retention, window: months }),
    periods({ ...retention, window: forever }), periods(compaction), periods(collection), periods(history),
  ]).toEqual([7, 7, 2, 0, 2, 0, 0]);
  expect([
    periods({ ...retention, lookback: 90 }), periods({ ...retention, window: months, lookback: 3 }),
    periods({ ...retention, window: forever, lookback: 5 }), periods({ ...compaction, lookback: 1 }),
  ]).toEqual([90, 3, 5, 1]);
});

test("a declaration is read by the member its kind names, and a key of another member is refused", () => {
  expect(issuesOf(TaskPolicySchema, { ...retention, kind: "traces" })).toEqual([{ code: "invalid_union", path: ["kind"] }]);
  expect(issuesOf(TaskPolicySchema, without(retention, "kind"))).toEqual([{ code: "invalid_union", path: ["kind"] }]);
  expect(issuesOf(TaskPolicySchema, { ...retention, every_days: 30 })).toEqual([{ code: "unrecognized_keys", path: [] }]);
  expect(issuesOf(TaskPolicySchema, { ...history, mark_lookback_days: 3 })).toEqual([{ code: "unrecognized_keys", path: [] }]);
});

test("a key a person once wrote and nothing reads is refused rather than ignored", () => {
  expect(issuesOf(TaskPolicySchema, { ...retention, fold: { dry_run: false } })).toEqual([{ code: "unrecognized_keys", path: [] }]);
  expect(issuesOf(TaskPolicySchema, { ...without(retention, "owns"), owns_everything_else_under: ["state"] }))
    .toEqual([{ code: "invalid_type", path: ["owns"] }, { code: "unrecognized_keys", path: [] }]);
  const renamed = { ...without(compaction, "month_deletes_dry_run"), monthly_window_dry_run: false };
  expect(issuesOf(TaskPolicySchema, renamed)).toEqual([
    { code: "invalid_type", path: ["month_deletes_dry_run"] }, { code: "unrecognized_keys", path: [] },
  ]);
});

test("every kind says in so many words whether it deletes, how many, what it owns and its lifecycle", () => {
  for (const baseline of Object.values(members)) {
    for (const key of ["lifecycle_status", "window", "dry_run", "max_deletes_per_run", "owns"]) {
      expect(issuesOf(TaskPolicySchema, without(baseline, key)).map(issue => issue.path)).toEqual([[key]]);
    }
    expect(issuesOf(TaskPolicySchema, { ...baseline, max_deletes_per_run: baseline.kind === "compaction" ? null : 0 })).toEqual([]);
    expect(issuesOf(TaskPolicySchema, { ...baseline, lifecycle_status: "stopped" })).toEqual([{ code: "invalid_value", path: ["lifecycle_status"] }]);
  }
  expect(issuesOf(TaskPolicySchema, { ...retention, max_deletes_per_run: -1 })).toEqual([{ code: "too_small", path: ["max_deletes_per_run"] }]);
});

test("a window is whole days or months of at least one, or forever with no number", () => {
  expect(WindowSchema.parse({ unit: "forever" })).toEqual({ unit: "forever" });
  for (const window of [{ unit: "days", value: 0 }, { unit: "months", value: 0 }, { unit: "days", value: 1.5 }]) {
    expect(issuesOf(TaskPolicySchema, { ...retention, window }).map(issue => issue.path)).toEqual([["window", "value"]]);
  }
  expect(issuesOf(TaskPolicySchema, { ...retention, window: { unit: "forever", value: 3 } })).toEqual([{ code: "unrecognized_keys", path: ["window"] }]);
  expect(issuesOf(TaskPolicySchema, { ...retention, window: { unit: "weeks", value: 1 } })).toEqual([{ code: "invalid_union", path: ["window", "unit"] }]);
});

test("a history or collection window is whole days, and a compaction window is forever", () => {
  for (const kind of [history, collection]) {
    for (const window of [{ unit: "months", value: 14 }, { unit: "forever" }]) {
      expect(refusedUnder(TaskPolicySchema, { ...kind, window }, "window")).toBe(true);
    }
  }
  expect(refusedUnder(TaskPolicySchema, { ...compaction, window: { unit: "days", value: 90 } }, "window")).toBe(true);
});

test("a folder a task owns is never also read, whether equal, inside or around the owned folder", () => {
  for (const baseline of [retention, compaction, history]) {
    const owned = baseline.owns[0]!;
    for (const read of [owned, `${owned}/2026`, owned.split("/")[0]!]) {
      expect(issuesOf(TaskPolicySchema, { ...baseline, reads: ["state/seen", read] })).toEqual([{ code: "custom", path: ["reads", 1] }]);
    }
  }
  expect(issuesOf(TaskPolicySchema, { ...collection, owns: ["state/a"], reads: ["state/a/b"] })).toEqual([{ code: "custom", path: ["reads", 0] }]);
});

test("a folder that only shares letters with an owned one is not nested, and another task's folder may be read", () => {
  expect(issuesOf(TaskPolicySchema, { ...retention, reads: ["state/traces-archive", "state/seen"] })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...retention, owns: ["state/traces"], reads: ["state/trace"] })).toEqual([]);
});

test("an owned or read folder is a relative POSIX path and an appended ledger is a registered one", () => {
  for (const path of ["../x", "/abs", "a\\b", "a//b", "C:/x", ""]) {
    expect(refusedUnder(TaskPolicySchema, { ...retention, owns: [path] }, "owns")).toBe(true);
    expect(refusedUnder(TaskPolicySchema, { ...retention, reads: [path] }, "reads")).toBe(true);
  }
  expect(issuesOf(TaskPolicySchema, { ...retention, appends_to: ["item-health-summary"] })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...retention, appends_to: ["nowhere"] }).map(issue => issue.path)).toEqual([["appends_to", 0]]);
});

test("a retention task keeps an optional lookback of at least one and series that are named by slug", () => {
  expect(issuesOf(TaskPolicySchema, { ...retention, lookback: 0 })).toEqual([{ code: "too_small", path: ["lookback"] }]);
  expect(issuesOf(TaskPolicySchema, { ...retention, lookback: 90 })).toEqual([]);
  const series = { aggregate: { unit: "forever" }, "full-grain": { unit: "months", value: 14 } };
  expect(TaskPolicySchema.parse({ ...retention, series })).toMatchObject({ series });
  expect(issuesOf(TaskPolicySchema, { ...retention, series: {} })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...retention, series: { "Full Grain": { unit: "forever" } } })).toEqual([{ code: "invalid_key", path: ["series", "Full Grain"] }]);
  expect(refusedUnder(TaskPolicySchema, { ...retention, series: { aggregate: { unit: "days", value: 0 } } }, "series")).toBe(true);
});

test("a collection task prunes one of two named collections and reads at least a day of its own record", () => {
  expect(issuesOf(TaskPolicySchema, { ...collection, collection: "workflow-caches" })).toEqual([{ code: "invalid_value", path: ["collection"] }]);
  expect(issuesOf(TaskPolicySchema, without(collection, "collection"))).toEqual([{ code: "invalid_value", path: ["collection"] }]);
  expect(issuesOf(TaskPolicySchema, { ...collection, collection: "workflow-runs", mark_lookback_days: 1 })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...collection, mark_lookback_days: 0 })).toEqual([{ code: "too_small", path: ["mark_lookback_days"] }]);
});

test("a compaction carries no second window, no ceiling and no month a re-run can still reach", () => {
  expect(issuesOf(TaskPolicySchema, { ...compaction, max_deletes_per_run: 50 }).map(issue => issue.path)).toEqual([["max_deletes_per_run"]]);
  expect(GITHUB_RERUN_DAYS).toBe(30);
  expect(issuesOf(TaskPolicySchema, { ...compaction, daily_keep_days: GITHUB_RERUN_DAYS })).toEqual([{ code: "too_small", path: ["daily_keep_days"] }]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, daily_keep_days: GITHUB_RERUN_DAYS + 1 })).toEqual([]);
});

test("a compaction names every setting it runs with, and only the roots, the lookback and the two yearly keys may be left out", () => {
  const optional = { reads: [], appends_to: [], state_roots: ["state"], lookback: 2, yearly_keep_months: null, yearly_prune_enable: false };
  const full = { ...compaction, ...optional };
  expect(issuesOf(TaskPolicySchema, full)).toEqual([]);
  for (const key of Object.keys(optional)) expect(issuesOf(TaskPolicySchema, without(full, key))).toEqual([]);
  for (const key of Object.keys(compaction)) {
    const issues = issuesOf(TaskPolicySchema, without(full, key));
    expect(issues.map(issue => issue.path[0])).toEqual([key]);
  }
  for (const key of ["max_periods_per_run", "max_raw_files_per_period", "compact_after_days"]) {
    expect(issuesOf(TaskPolicySchema, { ...compaction, [key]: 0 })).toEqual([{ code: "too_small", path: [key] }]);
  }
  expect(issuesOf(TaskPolicySchema, { ...compaction, lookback: 0 })).toEqual([{ code: "too_small", path: ["lookback"] }]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, ledger: "nowhere" })).toEqual([{ code: "invalid_value", path: ["ledger"] }]);
});

test("a prune refusal is null or a sentence, never an empty string", () => {
  expect(issuesOf(TaskPolicySchema, { ...compaction, prune_refusal: "Trial data is not a prune target." })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, prune_refusal: "" })).toEqual([{ code: "too_small", path: ["prune_refusal"] }]);
});

test("packing years needs a monthly window of forever and a wait past the next January", () => {
  const earliest = compaction.daily_keep_days + JANUARY_DAYS + 1;
  expect(earliest).toBe(77);
  expect(issuesOf(TaskPolicySchema, { ...compaction, ...packing })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, monthly_keep_days: earliest })).toEqual([{ code: "custom", path: ["monthly_window"] }]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, ...packing, monthly_keep_days: earliest - 1 })).toEqual([{ code: "custom", path: ["monthly_keep_days"] }]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, ...packing, monthly_keep_days: 0 }).map(issue => issue.code)).toContain("too_small");
});

test("yearly expiry needs year packing, a positive wait, and a switch that has a wait to switch on", () => {
  expect(issuesOf(TaskPolicySchema, { ...compaction, yearly_keep_months: 36 })).toEqual([{ code: "custom", path: ["yearly_keep_months"] }]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, ...packing, yearly_keep_months: 0 })).toEqual([{ code: "too_small", path: ["yearly_keep_months"] }]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, yearly_prune_enable: true })).toEqual([{ code: "custom", path: ["yearly_prune_enable"] }]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, ...packing, yearly_keep_months: 36, yearly_prune_enable: true })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, ...packing, yearly_keep_months: 36 })).toEqual([]);
});

test("a compaction names each state root once", () => {
  expect(issuesOf(TaskPolicySchema, { ...compaction, state_roots: ["state/a", "state/b"] })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...compaction, state_roots: ["state/a", "state/a"] })).toEqual([{ code: "custom", path: ["state_roots"] }]);
});

test("a history task says how often the squash pushes and how long it waits, and it never pushes less than once", () => {
  for (const key of ["every_days", "push_attempts", "push_retry_delay_seconds"]) {
    expect(issuesOf(TaskPolicySchema, without(history, key))).toEqual([{ code: "invalid_type", path: [key] }]);
  }
  expect(issuesOf(TaskPolicySchema, { ...history, push_attempts: 0 })).toEqual([{ code: "too_small", path: ["push_attempts"] }]);
  expect(issuesOf(TaskPolicySchema, { ...history, push_attempts: 1 })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...history, push_retry_delay_seconds: -1 })).toEqual([{ code: "too_small", path: ["push_retry_delay_seconds"] }]);
  expect(issuesOf(TaskPolicySchema, { ...history, push_retry_delay_seconds: 0 })).toEqual([]);
  expect(issuesOf(TaskPolicySchema, { ...history, every_days: 0 })).toEqual([{ code: "too_small", path: ["every_days"] }]);
});
