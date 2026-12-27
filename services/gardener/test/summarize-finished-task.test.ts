/** Does the summary of a finished task keep the counts and closed words the reply carries, and leave every list and sentence to the task's own event? */
import { describe, expect, test } from "bun:test";
import { TaskFinishedDataSchema } from "@idhazh/common-contracts";
import { TaskSummarySchema } from "../src/declare-run-gardener-shard";
import { summarizeFinishedTask } from "../src/summarize-finished-task";
import { buildFailedTask, buildFinishedTask } from "./build-gardener-event-data";

const PERIODS = {
  days_packed: ["2026-09-20", "2026-09-21"], days_retaken: ["2026-09-19"], months_closed: ["2026-08"], years_packed: [], years_expired: ["2023"],
  months_dropped: ["2026-01", "2026-02"], raw_days_dropped: ["2026-07-01"], empty_periods: ["2026-09-22"], lost_days: [], set_aside_paths: ["state/raw/gardener/notes.txt"],
  daily_mark: "2026-09-21", monthly_mark: "2026-08", yearly_mark: null,
};

describe("the summary of a finished task", () => {
  test("keeps how the task ended as words, and its two lists as counts, and nothing a person would read as a sentence", () => {
    const finished = TaskFinishedDataSchema.parse(buildFinishedTask({
      taken: ["state/a/1.txt", "state/a/2.txt", "state/a/3.txt"], written: ["state/a/summary.txt"], bytes_freed: 1200, resume_from: "2026-09-21",
    }));

    const summary = summarizeFinishedTask(finished);

    expect(TaskSummarySchema.parse(summary)).toEqual(summary);
    expect(summary).toMatchObject({
      task: "compact-visual-prunes", outcome: "ceiling", dry_run: false, collection: null, taken_count: 3, written_count: 1, bytes_freed: 1200,
      stopped_because: "ceiling", resume_from: "2026-09-21", fault: null, error: null, where: null, periods: null,
    });
    const text = JSON.stringify(summary);
    expect(text).not.toContain("state/a/1.txt");
    expect(text).not.toContain(finished.next);
  });

  test("groups what a pass handled without stopping by note, in the order it first met them, with the first subject and how many", () => {
    const finished = TaskFinishedDataSchema.parse(buildFinishedTask({
      recovered: [
        { note: "set-aside", subject: "2026-09-22" }, { note: "carried-over", subject: "2026-09-24" }, { note: "set-aside", subject: "2026-09-23" },
        { note: "set-aside", subject: "2026-09-25" },
      ],
    }));

    expect(summarizeFinishedTask(finished).recovered).toEqual([
      { note: "set-aside", first_subject: "2026-09-22", count: 3 }, { note: "carried-over", first_subject: "2026-09-24", count: 1 },
    ]);
  });

  test("keeps what a compaction did as a count for each list, and no period itself", () => {
    const finished = TaskFinishedDataSchema.parse(buildFinishedTask({ periods: PERIODS }));

    expect(summarizeFinishedTask(finished).periods).toEqual({
      days_packed: 2, days_retaken: 1, months_closed: 1, years_packed: 0, years_expired: 1, months_dropped: 2, raw_days_dropped: 1, empty_periods: 1,
      lost_days: 0, set_aside_paths: 1,
    });
  });

  test("keeps a failed task's fault, the type of its exception and the place it was raised, which are code and not what it said", () => {
    const summary = summarizeFinishedTask(TaskFinishedDataSchema.parse(buildFailedTask()));

    expect(summary).toMatchObject({ outcome: "failed", stopped_because: "failed", fault: "raised", error: "KeyError", where: "src/run-shard.ts:302", taken_count: 0 });
  });

  test("says which GitHub collection a collection task took members of, so a count of members is not read as a count of files", () => {
    const summary = summarizeFinishedTask(TaskFinishedDataSchema.parse(buildFinishedTask({ collection: "workflow-artifacts", taken: ["111", "112"] })));

    expect([summary.collection, summary.taken_count]).toEqual(["workflow-artifacts", 2]);
  });
});
