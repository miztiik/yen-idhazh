/** Does a task end on the right word and give a person accurate next-step copy, and does its finished event say what its pass did and name its error without quoting it? */
import { describe, expect, test } from "bun:test";
import { GardenerFaultSchema, RecoveryNoteSchema, TaskOutcomeSchema, stopFor } from "@idhazh/common-contracts";
import type { GardenerFault, TaskOutcome } from "@idhazh/common-contracts";
import { PeriodMaintenanceFailure } from "@idhazh/ledger-file-writer";
import { classifyTaskOutcome } from "../src/classify-task-outcome";
import { createTaskFinishedData } from "../src/create-task-finished-data";
import { FAULT_REASONS, RECOVERY_NOTES, TASK_NEXT_STEPS, nextStepOf } from "../src/declare-task-next-steps";
import { createPass } from "../src/declare-task-pass";
import type { Pass, PassFields } from "../src/declare-task-pass";
import { TaskInputError } from "../src/declare-task-errors";

// Three run ids, oldest first, in the order a pass takes them; the one a pass stopped at; and the setting that makes a task live.
const TAKEN = ["18000000001", "18000000002", "18000000003"];
const NEXT = "18000000004";
const SETTING = "dry_run: false in config/gardener/<task>.json";

// The fault each stop that has one carries, unless a case names another.
const NATURAL_FAULT = { failed: "raised", deferred: "api-unavailable" } as const;

// A pass over GitHub artifacts that took `taken` and stopped where it says. The counts agree the way `takeMembers`
// keeps them: a member the pass stopped at was selected and not taken, and a stop for a fault carries that fault.
function aPass(changes: { dry_run: boolean; stopped_because: Pass["stopped_because"] } & Partial<PassFields>): Pass {
  const taken = changes.taken ?? TAKEN;
  const stopped = changes.stopped_because;
  return createPass({
    collection: "workflow-artifacts", since: null, until: "2026-07-06", ceiling: stopped === "ceiling" ? taken.length : null, seen: 10,
    selected: taken.length + (changes.resume_from === undefined || changes.resume_from === null ? 0 : 1), written: [], bytes_freed: 0,
    resume_from: null, fault: stopped === "failed" || stopped === "deferred" ? NATURAL_FAULT[stopped] : null, ...changes, taken,
  });
}

// A pass that found nothing to do, before it says which idle word it is.
const NOTHING = aPass({ dry_run: false, stopped_because: "exhausted", taken: [] });

const WORDS: readonly (readonly [string, Pass, TaskOutcome])[] = [
  ["a defect first, even on a dry run", aPass({ dry_run: true, stopped_because: "failed", resume_from: NEXT }), "failed"],
  ["an outage", aPass({ dry_run: false, stopped_because: "deferred", resume_from: NEXT }), "deferred"],
  ["work only reported, before the ceiling", aPass({ dry_run: true, stopped_because: "ceiling", resume_from: NEXT }), "dry-run"],
  ["a live compaction whose only work is the window's reported drops", { ...NOTHING, selected: 6 }, "dry-run"],
  ["work done and more left", aPass({ dry_run: false, stopped_because: "ceiling", resume_from: NEXT }), "ceiling"],
  ["work done and nothing left", aPass({ dry_run: false, stopped_because: "exhausted" }), "done"],
  [
    "GitHub refused every member", { ...aPass({ dry_run: false, stopped_because: "exhausted", taken: [], recovered: [{ note: "not-deletable", subject: TAKEN[0] ?? "" }] }), selected: 1 },
    "done",
  ],
  ["nothing reached its line", NOTHING, "not-due"],
  ["the ledger holds nothing", { ...NOTHING, idle_outcome: "empty" }, "empty"],
  ["nothing inside the range", { ...NOTHING, idle_outcome: "outside-range" }, "outside-range"],
  ["a report filed every pass is not work", { ...NOTHING, appended: ["state/raw/visual-prunes/x.parquet"] }, "not-due"],
];

test.each(WORDS)("a task ends on the first word that holds: %s", (_label, pass, word) => {
  expect(classifyTaskOutcome(pass)).toBe(word);
});

const finishedOf = (pass: Pass, failure: unknown = null) => createTaskFinishedData(pass, { task: "workflow-artifacts", durationMs: 0, failure, collection: null });

// A sentence that says a member is gone in one of these direct forms would disagree with the fields of the event, which say what was taken.
const EXPLICIT_REMOVAL_FORM = /\b(?:(?:member|file|day|period)s?\s+(?:is|are|was|were|has been|have been)\s+(?:gone|deleted|removed)|(?:gone|deleted|removed)\s+(?:\d+\s+)?(?:member|file|day|period)s?)\b/i;

describe("the sentences a person reads", () => {
  test("every word a record or a line can hold has a sentence, and none is blank", () => {
    expect(Object.keys(FAULT_REASONS).sort()).toEqual([...GardenerFaultSchema.options].sort());
    expect(Object.keys(RECOVERY_NOTES).sort()).toEqual([...RecoveryNoteSchema.options].sort());
    expect(Object.keys(TASK_NEXT_STEPS).sort()).toEqual([...TaskOutcomeSchema.options].sort());
    for (const sentence of [...Object.values(FAULT_REASONS), ...Object.values(RECOVERY_NOTES), ...Object.values(TASK_NEXT_STEPS)]) {
      expect(sentence.trim()).not.toBe("");
    }
  });

  test("the fixed guidance never says a member is gone, because the event's own fields say what was taken", () => {
    expect(EXPLICIT_REMOVAL_FORM.test("a member has been removed")).toBe(true);
    expect(EXPLICIT_REMOVAL_FORM.test("Removed 3 members")).toBe(true);
    expect(EXPLICIT_REMOVAL_FORM.test("files are gone")).toBe(true);
    for (const sentence of [...Object.values(FAULT_REASONS), ...Object.values(TASK_NEXT_STEPS), ...Object.values(RECOVERY_NOTES)]) {
      expect(EXPLICIT_REMOVAL_FORM.test(sentence)).toBe(false);
    }
  });

  test("every sentence is ASCII, so a line and a summary that carry one stay ASCII", () => {
    for (const sentence of [...Object.values(FAULT_REASONS), ...Object.values(RECOVERY_NOTES), ...Object.values(TASK_NEXT_STEPS)]) {
      expect(/^[\x20-\x7e]+$/.test(sentence)).toBe(true);
    }
  });

  test("a task a fault stopped is told its fault's own sentence, and one that was not is told its outcome's", () => {
    expect(nextStepOf("failed", "raised")).toBe(FAULT_REASONS.raised);
    expect(nextStepOf("deferred", null)).toBe(TASK_NEXT_STEPS.deferred);
  });
});

describe("a finished task's event", () => {
  test("a dry run names the setting that makes it live and says nothing was changed", () => {
    const said = finishedOf({ ...aPass({ dry_run: true, stopped_because: "exhausted", taken: [] }), selected: 1 }).next;

    expect(said).toContain(SETTING);
    expect(said).not.toContain("--no-dry-run");
    expect(said).toContain("nothing was changed");
    expect(EXPLICIT_REMOVAL_FORM.test(said)).toBe(false);
  });

  test.each(GardenerFaultSchema.options)("a task stopped by the fault %s ends failed or deferred as its stop says, with that fault's own sentence", (fault: GardenerFault) => {
    const data = finishedOf({ ...aPass({ dry_run: false, stopped_because: stopFor(fault), resume_from: NEXT }), fault });

    expect(data.outcome).toBe(stopFor(fault) === "failed" ? "failed" : "deferred");
    expect(data.next).toBe(FAULT_REASONS[fault]);
  });

  test("says how loud each ending is: a defect an error, a cause outside the code a warning, every other ending information", () => {
    const severities = Object.fromEntries(WORDS.map(([, pass, word]) => [word, finishedOf(pass).severity]));

    expect(severities).toEqual({
      failed: "error", deferred: "warning", "dry-run": "info", ceiling: "info", done: "info", "not-due": "info", empty: "info", "outside-range": "info",
    });
  });

  test("says what its pass did, and names its error by type and place alone: the exception's text reaches no line", () => {
    const pass = aPass({ dry_run: false, stopped_because: "failed", resume_from: NEXT });
    const refused = new TaskInputError("Breaking: click https://example.invalid/now");

    const data = finishedOf(pass, refused);

    expect(data.outcome).toBe("failed");
    expect([data.taken, data.resume_from, data.fault]).toEqual([[...TAKEN], NEXT, "raised"]);
    expect(data.next).toBe(FAULT_REASONS.raised);
    expect(data.error).toBe("TaskInputError");
    expect(data.where === null || data.where.startsWith("src/")).toBe(true);
    expect(JSON.stringify(data)).not.toContain("example.invalid");
    expect(data.periods).toBeNull();
  });

  test("a pass that raised nothing names no error and no place", () => {
    expect([finishedOf(NOTHING).error, finishedOf(NOTHING).where, finishedOf(NOTHING).writer_failure]).toEqual([null, null, null]);
  });

  test("a ledger file writer failure names its stage and code, and nothing its cause said", () => {
    const full = Object.assign(new Error("no space left writing example.invalid/row"), { code: "ENOSPC" });

    const data = finishedOf(aPass({ dry_run: false, stopped_because: "failed", taken: [] }), new PeriodMaintenanceFailure("write-compact", full));

    expect([data.error, data.writer_failure]).toEqual(["PeriodMaintenanceFailure", { stage: "write-compact", code: "no-space" }]);
    expect(JSON.stringify(data)).not.toContain("example.invalid");
  });
});
