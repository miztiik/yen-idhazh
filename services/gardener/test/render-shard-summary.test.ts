/** Does a shard's summary page say each block, and hold no text a file or an exception said? */
import { describe, expect, test } from "bun:test";
import { ShardPublishedDataSchema } from "@idhazh/common-contracts";
import type { PeriodCounts, TaskSummary } from "../src/declare-run-gardener-shard";
import { nextStepOf } from "../src/declare-task-next-steps";
import { renderShardSummary } from "../src/render-shard-summary";

const RUN_ID = "2026-09-27-18012345678";
const RECORD = "state/raw/gardener/2026/10/08/0b6f8a52-4f0e-4c55-9a7a-3d1b2c9e7f10.parquet";
const NO_PERIODS: PeriodCounts = {
  days_packed: 0, days_retaken: 0, months_closed: 0, years_packed: 0, years_expired: 0, months_dropped: 0, raw_days_dropped: 0, empty_periods: 0, lost_days: 0,
  set_aside_paths: 0,
};

// One task's ending: nothing taken or written unless `changes` says so.
function task(name: string, outcome: TaskSummary["outcome"], changes: Partial<TaskSummary> = {}): TaskSummary {
  return {
    task: name, outcome, dry_run: outcome === "dry-run", collection: null, taken_count: 0, written_count: 0, bytes_freed: 0, stopped_because: "exhausted",
    resume_from: null, fault: null, error: null, where: null, recovered: [], periods: null, ...changes,
  };
}

const periods = (counted: Partial<PeriodCounts>): PeriodCounts => ({ ...NO_PERIODS, ...counted });

// Shard 2's last word: its record landed on the first try, unless `changes` says otherwise.
function shard(finished: readonly TaskSummary[], changes: Record<string, unknown> = {}) {
  return ShardPublishedDataSchema.parse({
    severity: "info", shard: 2, run_id: RUN_ID, attempt: 1, tasks: finished.map(each => each.task),
    failed_tasks: finished.filter(each => each.outcome === "failed").map(each => each.task), landing: "landed", push_try: 1, push_tries: 6, record: RECORD,
    downloaded_bytes: 13_002_342, max_downloaded_mb: 128, exit_code: 0, means: "no task failed", ...changes,
  });
}

const DONE_LINE = "- *done*: it finished its work for this wake, and the next wake takes what reaches its line by then";
const DRY_RUN_LINE = "- *dry-run*: nothing was changed: it only named the work it found. Set dry\\_run: false in config/gardener/&lt;task&gt;.json to let it do that work, "
  + "except that a compaction keeps the old months and raw days it found until month\\_deletes\\_dry\\_run: false is set there too";

describe("the summary of a shard", () => {
  test("that passed says where its record went and gives one row a task, the words once and what each handled without stopping", () => {
    const finished = [
      task("compact-gardener", "dry-run", { periods: periods({ days_packed: 2 }) }),
      task("compact-visual-prunes", "done", {
        periods: periods({ days_packed: 3, months_closed: 1 }), recovered: [{ note: "repacked-from-raw", first_subject: "2026-09-20", count: 2 }],
      }),
      task("traces", "not-due"),
      task("workflow-artifacts", "deferred", { collection: "workflow-artifacts", taken_count: 3, stopped_because: "deferred", resume_from: "123457", fault: "api-unavailable" }),
    ];

    expect(renderShardSummary(shard(finished), finished)).toBe([
      "### No task failed; deferred: `workflow-artifacts` (exit 0)",
      "",
      `The shard's changes and its record landed on main on try 1 of up to 6: \`${RECORD}\`.`,
      "",
      "The tasks downloaded 12.4 MB of their 128 MB budget (`max_downloaded_mb`).",
      "",
      "| Task | How it ended | What it did |",
      "| --- | --- | --- |",
      "| `compact-gardener` | dry-run | would pack 2 days |",
      "| `compact-visual-prunes` | done | packed 3 days, closed 1 month |",
      "| `traces` | not-due | nothing |",
      "| `workflow-artifacts` | deferred (api-unavailable) | deleted 3 artifacts, then stopped while it worked on 123457 |",
      "",
      "What the words mean, and what happens next:",
      "",
      DRY_RUN_LINE,
      DONE_LINE,
      "- *not-due*: nothing has reached its line yet",
      "- *api-unavailable*: GitHub's API did not answer, so the next wake asks again",
      "",
      "Handled without stopping:",
      "",
      "- `compact-visual-prunes`, 2026-09-20 and 1 more: packed again from its raw files, because no index named it (repacked-from-raw)",
      "",
    ].join("\n"));
  });

  test("a code defect stopped leads with the defect, bold in its row, which names the error's type and place", () => {
    const finished = [
      task("defect", "failed", { stopped_because: "failed", fault: "raised", error: "KeyError", where: "src/run-shard.ts:302" }),
      task("old-days", "done", { taken_count: 1, bytes_freed: 6 }),
    ];

    expect(renderShardSummary(shard(finished, { exit_code: 1, means: "a task or the shard itself failed, and a person reads why", downloaded_bytes: 0 }), finished)).toBe([
      "### A task or the shard itself failed, and a person reads why; a code defect stopped `defect` (exit 1)",
      "",
      `The shard's changes and its record landed on main on try 1 of up to 6: \`${RECORD}\`.`,
      "",
      "The tasks downloaded 0.0 MB of their 128 MB budget (`max_downloaded_mb`).",
      "",
      "| Task | How it ended | What it did |",
      "| --- | --- | --- |",
      "| `defect` | **failed** (raised) | stopped by `KeyError` at `src/run-shard.ts:302` |",
      "| `old-days` | done | deleted 1 file, freed 6 bytes |",
      "",
      "What the words mean, and what happens next:",
      "",
      "- *raised*: a code defect stopped it, and the log names the error",
      DONE_LINE,
      "",
    ].join("\n"));
  });

  test("a known refusal stopped says manual action is required, and does not call its condition a code defect", () => {
    const finished = [task("compact-gardener", "failed", { stopped_because: "failed", fault: "manual-action", error: "ManualActionError", where: "src/absent-indexes.ts:111" })];

    const page = renderShardSummary(shard(finished, { exit_code: 1, means: "a task or the shard itself failed, and a person reads why", downloaded_bytes: 0 }), finished);

    expect(page.split("\n")[0]).toBe("### A task or the shard itself failed, and a person reads why; manual action is required for `compact-gardener` (exit 1)");
    expect(page).not.toContain("a code defect stopped `compact-gardener`");
    expect(page).toContain("| `compact-gardener` | **failed** (manual-action) | stopped by `ManualActionError` at `src/absent-indexes.ts:111` |");
  });
});

describe("where the record went, or why nothing landed", () => {
  const TWO_STALE = ["state/compact/x/index/daily.json", "state/compact/x/index/monthly.json"];
  const stopped = { landing: null, push_try: null, stopped_because: "check-refused", exit_code: 2 };
  const old = task("old-days", "done", { taken_count: 1 });

  test.each([
    ["already on main", {}, { landing: "already-on-main", push_try: 2 },
      `A previous try in this job had already landed the shard's changes and its record: \`${RECORD}\`.`],
    ["stale, one path", {}, { landing: "stale", stale_paths: TWO_STALE.slice(0, 1) },
      `Nothing landed, not even the record (stale): main changed \`${TWO_STALE[0]}\` after the commit the shard ran on. The next wake does the work again.`],
    ["stale, two paths", {}, { landing: "stale", stale_paths: TWO_STALE },
      `Nothing landed, not even the record (stale): main changed \`${TWO_STALE[0]}\` and 1 more of the shard's files after the commit the shard ran on. The next wake does the work again.`],
    ["stale, more paths than the event names", {}, { landing: "stale", stale_paths: Array.from({ length: 20 }, (_, index) => `state/old/${String(index).padStart(2, "0")}.txt`), stale_count: 25 },
      "Nothing landed, not even the record (stale): main changed `state/old/00.txt` and 24 more of the shard's files after the commit the shard ran on. The next wake does the work again."],
    ["lost", {}, { landing: "lost", push_try: 6 },
      "Nothing landed (lost): all 6 tries failed, and main changed during the last one, so other writers were landing first. The next wake does the work again."],
    ["refused", {}, { landing: "refused", push_try: 6, exit_code: 3 },
      "Nothing landed (refused): main did not change during try 6 of 6, so no other writer beat that push, and main refused it. The next wake tries again."],
    ["a check that refused it after the record was written", {}, stopped,
      `The tasks ran, but nothing landed, not even the record (\`${RECORD}\`). The log says which check refused it.`],
    ["a check that refused it after a task ran, with no record", { finished: [old] }, { ...stopped, record: null },
      "The tasks ran, but the shard wrote no record and nothing landed. The log says which check refused it."],
    ["a check that refused it before any task", {}, { ...stopped, record: null, downloaded_bytes: null },
      "The shard stopped before its first task, so no task ran and nothing landed. The log says why."],
    ["a listing that failed", {}, { ...stopped, record: null, downloaded_bytes: null, stopped_because: "listing-failed", error: "ValueError", where: "src/read-shard-listing.ts:134", exit_code: 1 },
      "No task ran and nothing landed: the shard could not list the files its tasks work on (`ValueError` at `src/read-shard-listing.ts:134`). The next wake tries again."],
    ["a crash with no place", {}, { ...stopped, record: null, downloaded_bytes: null, stopped_because: "crashed", error: "RuntimeError", exit_code: 1 },
      "The shard crashed on `RuntimeError`. This summary cannot say what ran or what landed; the log holds the rest."],
  ] as const)("%s", (_name, held, changes, sentence) => {
    const finished = "finished" in held ? held.finished : [];

    const page = renderShardSummary(shard(finished, changes), finished);

    expect(page.trimEnd().split("\n\n")[1]).toBe(sentence);
  });
});

describe("what the tasks downloaded", () => {
  test.each([
    ["within the budget", {}, "The tasks downloaded 12.4 MB of their 128 MB budget (`max_downloaded_mb`)."],
    ["a size that is nothing", { downloaded_bytes: 0 }, "The tasks downloaded 0.0 MB of their 128 MB budget (`max_downloaded_mb`)."],
    ["an exact tie, which rounds to the even digit as Python does", { downloaded_bytes: 1_310_720 }, "The tasks downloaded 1.2 MB of their 128 MB budget (`max_downloaded_mb`)."],
    ["over the budget", { downloaded_bytes: 141_557_760, over_budget: true },
      "The tasks downloaded 135.0 MB, 7.0 MB over the shard's 128 MB budget (`max_downloaded_mb`). A task did not fit its work to the budget: a code defect that repeats at every wake until a person fixes it. The log names the heaviest folders."],
    ["over the budget by a tie", { downloaded_bytes: 128 * 1_048_576 + 1_310_720, over_budget: true },
      "The tasks downloaded 129.2 MB, 1.2 MB over the shard's 128 MB budget (`max_downloaded_mb`). A task did not fit its work to the budget: a code defect that repeats at every wake until a person fixes it. The log names the heaviest folders."],
  ])("%s", (_name, changes, sentence) => {
    expect(renderShardSummary(shard([], changes), []).trimEnd().split("\n\n")[2]).toBe(sentence);
  });

  test("when nothing measured it says nothing of it", () => {
    expect(renderShardSummary(shard([], { downloaded_bytes: null }), [])).not.toContain("downloaded");
  });
});

describe("what a task did", () => {
  const row = (finished: TaskSummary) => renderShardSummary(shard([finished]), [finished]).split("\n").find(line => line.startsWith("| `"));

  test.each([
    ["a live pass that deleted and wrote", task("old", "done", { taken_count: 2, written_count: 1 }), "| `old` | done | deleted 2 files, wrote 1 file |"],
    ["a dry run, whose first part says it would", task("old", "dry-run", { taken_count: 1, written_count: 3, bytes_freed: 2_048 }), "| `old` | dry-run | would delete 1 file, write 3 files, free 2.0 KB |"],
    ["the bytes a pass freed, by unit", task("old", "done", { taken_count: 1, bytes_freed: 1_572_864 }), "| `old` | done | deleted 1 file, freed 1.5 MB |"],
    ["one byte", task("old", "done", { taken_count: 1, bytes_freed: 1 }), "| `old` | done | deleted 1 file, freed 1 byte |"],
    ["a tie of a kilobyte, which rounds to the even digit", task("old", "done", { taken_count: 1, bytes_freed: 1_280 }), "| `old` | done | deleted 1 file, freed 1.2 KB |"],
    ["artifacts of a collection", task("old", "done", { collection: "workflow-artifacts", taken_count: 1 }), "| `old` | done | deleted 1 artifact |"],
    ["a compaction, expired years first", task("compact", "done", { periods: periods({ days_packed: 1, years_expired: 2, empty_periods: 1, set_aside_paths: 2 }) }),
      "| `compact` | done | deleted 2 expired years, packed 1 day, recorded 1 empty period, set aside 2 unreadable files |"],
    ["the months and raw days a compaction found past its keep line", task("compact", "done", { periods: periods({ months_dropped: 1, raw_days_dropped: 3 }) }),
      "| `compact` | done | found 1 old month and 3 old raw days past the keep line |"],
    ["work and what found past the line", task("compact", "done", { periods: periods({ days_retaken: 1, months_dropped: 2 }) }),
      "| `compact` | done | re-packed 1 day; found 2 old months past the keep line |"],
    ["a deferred task and the member it worked on", task("slow", "deferred", { stopped_because: "deferred", resume_from: "a_b", fault: "api-unavailable" }),
      "| `slow` | deferred (api-unavailable) | stopped while it worked on a\\_b |"],
    ["a task that stopped by an error with no place", task("bad", "failed", { stopped_because: "failed", fault: "raised", error: "KeyError" }),
      "| `bad` | **failed** (raised) | stopped by `KeyError` |"],
  ])("%s reads as one row", (_name, finished, line) => {
    expect(row(finished)).toBe(line);
  });
});

describe("no text of a file or an exception", () => {
  test("is read as Markdown: each character that would be markup is escaped in a word a task or a note names", () => {
    const hostile = "<b>*_[x]|\\`&";
    const finished = [task("slow", "deferred", { stopped_because: "deferred", resume_from: hostile, fault: "api-unavailable", recovered: [{ note: "set-aside", first_subject: hostile, count: 2 }] })];

    const page = renderShardSummary(shard(finished), finished);
    const escaped = "&lt;b&gt;\\*\\_\\[x\\]\\|\\\\\\`&amp;";

    expect(page).toContain(`stopped while it worked on ${escaped} |`);
    expect(page).toContain(`- \`slow\`, ${escaped} and 1 more: a file it could not read was set aside: moved to the set-aside folder, or left where it is in a planner ledger (set-aside)`);
    expect(page).not.toContain("<b>");
  });

  test("is repeated in a sentence: every sentence of the page is one the tables of code hold", () => {
    const finished = [task("defect", "failed", { stopped_because: "failed", fault: "raised", error: "KeyError", where: "src/run-shard.ts:302" })];
    const page = renderShardSummary(shard(finished, { exit_code: 1, means: "a task or the shard itself failed, and a person reads why" }), finished);

    expect(page).toContain(`*raised*: ${nextStepOf("failed", "raised")}`);
  });
});
