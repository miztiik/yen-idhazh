/** Does the shard contract refuse every way a command or a reply could lie, name only closed words, and keep a reply inside what the service reads? */
import { describe, expect, test } from "bun:test";
import { PeriodsTakenSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { LANDING_CHECK_IDS } from "../src/declare-landing-checks";
import {
  MAX_SHARD_TASKS, PeriodCountsSchema, RunGardenerShardRequestSchema, RunGardenerShardResultSchema, SHARD_CHECK_IDS, ShardCheckSchema,
  TaskSummarySchema,
} from "../src/declare-run-gardener-shard";
import { SHARD_RUN_CHECK_IDS } from "../src/declare-shard-run";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { readGardenerServiceSettings } from "../src/read-gardener-service-settings";
import { COMMITTED_CONFIG, REPOSITORY_ROOT } from "./build-gardener-service";
import {
  buildCheckRefusedReply, buildFailedTaskSummary, buildLandedReply, buildReply, buildTaskSummary, buildThrownReply, COMMIT,
} from "./build-shard-reply";
import { measureSchemaBound } from "./measure-schema-bound";

const DISPATCH = { event: "schedule", telemetry_proof: false, force: false };

describe("the shard command", () => {
  test("is a shard number and the dispatch the plan was made from, and nothing else", () => {
    expect(RunGardenerShardRequestSchema.parse({ shard: 3, dispatch: DISPATCH })).toEqual({ shard: 3, dispatch: DISPATCH });
  });

  test.each([
    ["a task list, which would let matrix text choose the code that runs", { tasks: ["traces"] }],
    ["a task name", { task: "traces" }],
    ["a path", { path: "state/traces" }],
    ["a run id", { run_id: "2026-09-27-1" }],
    ["an attempt", { attempt: 1 }],
    ["a revision", { revision: COMMIT }],
    ["a day", { today: "2026-09-27" }],
    ["a dry run switch", { dry_run: true }],
    ["a retry policy", { retry: { attempts: 99 } }],
    ["a committer", { committer: { name: "x", email: "x@example.test" } }],
    ["a url", { url: "https://example.invalid/" }],
  ])("refuses %s: the strict body has no key for it", (_name, extra) => {
    expect(RunGardenerShardRequestSchema.safeParse({ shard: 0, dispatch: DISPATCH, ...extra }).success).toBe(false);
  });

  test.each([
    ["a negative shard", { shard: -1, dispatch: DISPATCH }],
    ["a shard that is not a whole number", { shard: 1.5, dispatch: DISPATCH }],
    ["a shard written as text", { shard: "0", dispatch: DISPATCH }],
    ["no shard", { dispatch: DISPATCH }],
    ["no dispatch", { shard: 0 }],
    ["a dispatch with a key it does not declare", { shard: 0, dispatch: { ...DISPATCH, tasks: ["traces"] } }],
    ["an event name outside the runner's grammar", { shard: 0, dispatch: { ...DISPATCH, event: "../etc" } }],
  ])("refuses %s", (_name, body) => {
    expect(RunGardenerShardRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe("a shard reply that is true", () => {
  test.each([
    ["landed", buildLandedReply()],
    ["already on main", buildReply("already-on-main")],
    ["stale", buildReply("stale")],
    ["lost", buildReply("lost")],
    ["refused", buildReply("refused")],
    ["stopped by a check after a task ran, with no record", buildCheckRefusedReply({ id: "path-not-owned", task: "old-days", path: "state/dir/a.txt" }, { record: null })],
    ["stopped by a check at landing, with the record it filed", buildCheckRefusedReply({ id: "landing-integrity", task: null, path: "state/old/a.txt" })],
    ["stopped by a check before any task ran", buildCheckRefusedReply({ id: "task-not-served", task: "old-days", path: null }, { record: null, finished: [] })],
    ["stopped because its files could not be listed", buildThrownReply("listing-failed")],
    ["stopped by a crash after its tasks ran", buildThrownReply("crashed", { finished: [buildTaskSummary("old-days")] })],
    ["over its download budget", buildLandedReply({ downloaded_bytes: 200_000_000, over_budget: true })],
  ])("is accepted when it is %s", (_name, reply) => {
    expect(RunGardenerShardResultSchema.parse(reply)).toEqual(reply);
  });

  test("says how every task that ran ended by count and closed word, and a recovery by its note, its first subject and how many", () => {
    const reply = buildLandedReply({
      tasks: ["compact-gardener", "workflow-artifacts"],
      finished: [
        buildTaskSummary("compact-gardener", {
          periods: { days_packed: 3, days_retaken: 0, months_closed: 1, years_packed: 0, years_expired: 0, months_dropped: 2, raw_days_dropped: 0, empty_periods: 0, lost_days: 0, set_aside_paths: 1 },
          recovered: [{ note: "set-aside", first_subject: "2026-09-22", count: 2 }, { note: "carried-over", first_subject: "2026-09-24", count: 1 }],
        }),
        buildTaskSummary("workflow-artifacts", { collection: "workflow-artifacts", dry_run: true, taken_count: 50 }),
      ],
    });

    expect(RunGardenerShardResultSchema.parse(reply)).toEqual(reply);
  });
});

describe("a shard reply that lies", () => {
  const landed = buildLandedReply();
  const stale = buildReply("stale");
  const check = { id: "path-not-owned", task: "old-days", path: "state/dir/a.txt" } as const;
  const wrong = (changes: Record<string, unknown>) => ({ ...landed, ...changes });

  // Each case is one way a reply could say what is not so, and the field the contract names when it refuses it.
  test.each([
    ["landed and stopped both", wrong({ stopped_because: "crashed" }), "stopped_because"],
    ["neither landed nor stopped", wrong({ landing: null, push_try: null, commit: null }), "stopped_because"],
    ["a landing with no record", wrong({ record: null }), "record"],
    ["a landing with no try", wrong({ push_try: null }), "push_try"],
    ["a try with no landing", buildCheckRefusedReply(check, { push_try: 1 }), "push_try"],
    ["a try past the tries allowed", wrong({ push_try: 7 }), "push_try"],
    ["stale paths on a shard that is not stale", wrong({ stale_paths: ["state/old/a.txt"], stale_count: 1 }), "stale_paths"],
    ["a stale shard that names no path", { ...stale, stale_paths: [], stale_count: 0 }, "stale_paths"],
    ["a stale shard that counts fewer paths than it lists", { ...stale, stale_paths: ["state/a", "state/b"], stale_count: 1 }, "stale_count"],
    ["a stale shard whose count is more than its list, which was not cut", { ...stale, stale_count: 5 }, "stale_count"],
    ["a count of stale paths on a shard that is not stale", wrong({ stale_count: 3 }), "stale_count"],
    ["an exception's type on a shard a check stopped", buildCheckRefusedReply(check, { error: "KeyError" }), "error"],
    ["a crash that names no exception", buildThrownReply("crashed", { error: null, where: null }), "error"],
    ["a place with no exception", wrong({ where: "src/a.ts:1" }), "where"],
    ["a shard over its budget that says nothing was downloaded", wrong({ over_budget: true, downloaded_bytes: null }), "downloaded_bytes"],
    ["a landed shard with no commit", wrong({ commit: null }), "commit"],
    ["a stale shard that names a commit", { ...stale, commit: COMMIT }, "commit"],
    ["a stopped shard that names a commit", buildThrownReply("crashed", { commit: COMMIT }), "commit"],
    ["a check on a shard no check stopped", wrong({ check }), "check"],
    ["a refused shard that names no check", buildCheckRefusedReply(check, { check: null }), "check"],
    ["tasks that ran which are not the first of the shard's, in order", wrong({ tasks: ["old-days", "other"], finished: [buildTaskSummary("other")] }), "finished"],
    ["more tasks run than the shard has", wrong({ finished: [buildTaskSummary("old-days"), buildTaskSummary("other")] }), "finished"],
    ["a landed shard that ran only some of its tasks", wrong({ tasks: ["old-days", "other"] }), "finished"],
    ["a shard that could not list its files and still ran a task", buildThrownReply("listing-failed", { finished: [buildTaskSummary("old-days")] }), "finished"],
    ["a task twice in one shard", wrong({ tasks: ["old-days", "old-days"], finished: [buildTaskSummary("old-days"), buildTaskSummary("old-days")] }), "tasks"],
    ["no task at all", wrong({ tasks: [], finished: [] }), "tasks"],
  ])("refuses %s", (_name, reply, field) => {
    const parsed = RunGardenerShardResultSchema.safeParse(reply);

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path).toEqual([field]);
  });

  test.each([
    ["a key it does not declare", { extra: 1 }],
    ["another version", { version: "2026-12-20" }],
    ["the plan's status", { status: "planned" }],
    ["a landing word of the delivery, not the shard's", { landing: "no-changes" }],
    ["a stop the Gardener does not know", { landing: null, push_try: null, commit: null, stopped_because: "timed-out" }],
    ["a commit that is not 40 hex digits", { commit: "a".repeat(39) }],
    ["a commit in capitals", { commit: "A".repeat(40) }],
    ["a shard counted from below zero", { shard: -1 }],
    ["more tasks than a reply can describe", { tasks: Array.from({ length: MAX_SHARD_TASKS + 1 }, (_, position) => `task-${position}`) }],
    ["more stale paths than a reply names", { ...stale, stale_paths: Array.from({ length: 21 }, (_, position) => `state/old/${position}.txt`), stale_count: 21 }],
  ])("refuses %s", (_name, changes) => {
    expect(RunGardenerShardResultSchema.safeParse({ ...landed, ...changes }).success).toBe(false);
  });
});

describe("a reply carries no word a file could have said", () => {
  // Text that would end a workflow command line, start another, close a code span or open an element.
  const HOSTILE = ["::error::", "a`b", "x%0Ay", "<script>", "a b", "a:b", "a\nb", "a,b"] as const;

  test.each(HOSTILE)("refuses %j as a task name, a path, a member id, an exception type and a place in the code", hostile => {
    const replies = [
      buildLandedReply({ tasks: [hostile], finished: [buildTaskSummary(hostile)] }),
      buildLandedReply({ record: `state/${hostile}.parquet` }),
      buildCheckRefusedReply({ id: "path-not-owned", task: hostile, path: null }),
      buildCheckRefusedReply({ id: "path-not-owned", task: null, path: `state/${hostile}` }),
      buildLandedReply({ finished: [buildTaskSummary("old-days", { resume_from: hostile })] }),
      buildLandedReply({ finished: [buildTaskSummary("old-days", { recovered: [{ note: "set-aside", first_subject: hostile, count: 1 }] })] }),
      buildLandedReply({ finished: [buildFailedTaskSummary("old-days", { error: hostile })] }),
      buildLandedReply({ finished: [buildFailedTaskSummary("old-days", { where: hostile })] }),
      buildThrownReply("crashed", { error: hostile }),
      buildThrownReply("crashed", { where: hostile }),
    ];

    for (const reply of replies) expect(RunGardenerShardResultSchema.safeParse(reply).success).toBe(false);
  });

  test("a check names one word of a closed list, which is the library's words and the landing's together", () => {
    expect([...SHARD_CHECK_IDS].sort()).toEqual([...SHARD_RUN_CHECK_IDS, ...LANDING_CHECK_IDS].sort());
    expect(new Set(SHARD_CHECK_IDS).size).toBe(SHARD_CHECK_IDS.length);
    for (const id of SHARD_CHECK_IDS) expect(ShardCheckSchema.safeParse({ id, task: null, path: null }).success).toBe(true);
    expect(ShardCheckSchema.safeParse({ id: "nothing-wrong", task: null, path: null }).success).toBe(false);
    expect(ShardCheckSchema.safeParse({ id: "path-not-owned", task: null }).success).toBe(false);
  });

  test("the counts of a compaction's periods are one for each list the event keeps, so a new list cannot be left out", () => {
    const lists = Object.entries(PeriodsTakenSchema.shape).filter(([, schema]) => schema instanceof z.ZodArray).map(([name]) => name);

    expect(Object.keys(PeriodCountsSchema.shape).sort()).toEqual(lists.sort());
  });
});

describe("a reply is bounded by its contract, not by what a wake happened to hold", () => {
  test("the most a reply can take is finite and fits what the service reads, so no shard can land and then fail to say so", async () => {
    const settings = await readGardenerServiceSettings(REPOSITORY_ROOT);

    const largest = measureSchemaBound(z.toJSONSchema(RunGardenerShardResultSchema, { io: "output" }));

    expect(Number.isFinite(largest)).toBe(true);
    expect(largest).toBeLessThanOrEqual(settings.max_response_bytes);
  });

  test("the most a command can take fits what the child reads", async () => {
    const settings = await readGardenerServiceSettings(REPOSITORY_ROOT);

    expect(measureSchemaBound(z.toJSONSchema(RunGardenerShardRequestSchema, { io: "input" }))).toBeLessThanOrEqual(settings.max_request_bytes);
  });

  test("the whole task list the committed config names fits in one shard, so `shards: 1` could not make a reply too big to send", async () => {
    const { config } = await readGardenerDeclarations(COMMITTED_CONFIG);

    expect(config.task_names.length).toBeLessThanOrEqual(MAX_SHARD_TASKS);
  });

  test("a list or a string nobody bounded has no bound, so the test above holds the contract and not an example", () => {
    expect(measureSchemaBound(z.toJSONSchema(z.strictObject({ names: z.array(z.string().max(8)) })))).toBe(Number.POSITIVE_INFINITY);
    expect(measureSchemaBound(z.toJSONSchema(z.strictObject({ name: z.string() })))).toBe(Number.POSITIVE_INFINITY);
    expect(measureSchemaBound(z.toJSONSchema(z.strictObject({ names: z.array(z.string().max(8)).max(2) })))).toBeLessThan(Number.POSITIVE_INFINITY);
  });

  test("a task that fills every field to its bound takes no more than the measured bound, which is an upper bound and not a guess", () => {
    const filled = buildTaskSummary("a".repeat(64), {
      resume_from: "a".repeat(512), error: "a".repeat(128), where: `${"a".repeat(250)}.ts:1`, fault: "raised", collection: "workflow-artifacts",
      taken_count: Number.MAX_SAFE_INTEGER, written_count: Number.MAX_SAFE_INTEGER, bytes_freed: Number.MAX_SAFE_INTEGER,
      recovered: (["repacked-from-raw", "recorded-lost", "reopened-month", "index-rebuilt", "set-aside", "carried-over", "not-deletable"] as const)
        .map(note => ({ note, first_subject: "a".repeat(512), count: Number.MAX_SAFE_INTEGER })),
      periods: Object.fromEntries(Object.keys(PeriodCountsSchema.shape).map(key => [key, Number.MAX_SAFE_INTEGER])) as never,
    });

    expect(TaskSummarySchema.safeParse(filled).success).toBe(true);
    expect(JSON.stringify(filled).length).toBeLessThanOrEqual(measureSchemaBound(z.toJSONSchema(TaskSummarySchema, { io: "output" })));
  });
});
