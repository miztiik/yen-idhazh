/** Does each control-runner evidence file get the writer, artifact name and receipt path the Python runners give it? */
import { describe, expect, test } from "bun:test";
import {
  CONTROL_JOBS, CONTROL_OPERATIONS, CONTROL_OPERATIONS_OF, nameControlArtifact, nameControlOpening, nameControlTask, nameRawScope,
} from "../src/name-control-evidence";
import type { ControlJob, ControlOperation } from "../src/name-control-evidence";

const REVISION = "0123456789abcdef0123456789abcdef01234567";
const RUN = { run_id: "2026-12-22-17", attempt: 2, revision: REVISION };

// Every job and operation with its names written out. `test_control_evidence_names_parity.py` holds the same
// names to the Python runners' own, so this table is what the two languages agree on.
const NAMES: readonly { job: ControlJob; operation: ControlOperation; opening: string; task: string }[] = [
  { job: "plan", operation: "plan",
    opening: "machine-receipts/2026-12-22/plan-0-host-fingerprint.json",
    task: "machine-receipts/2026-12-22/gardener-plan-0-task-performance.json" },
  { job: "history", operation: "check-history-eligibility",
    opening: "machine-receipts/2026-12-22/history-0-host-fingerprint.json",
    task: "machine-receipts/2026-12-22/gardener-check-history-eligibility-0-task-performance.json" },
  { job: "history", operation: "corpus-squash",
    opening: "machine-receipts/2026-12-22/history-0-host-fingerprint.json",
    task: "machine-receipts/2026-12-22/gardener-corpus-squash-0-task-performance.json" },
  { job: "publish-fingerprints", operation: "prepare-control-append",
    opening: "machine-receipts/2026-12-22/publish-fingerprints-0-host-fingerprint.json",
    task: "machine-receipts/2026-12-22/gardener-prepare-control-append-0-task-performance.json" },
];

describe("the names of every job's evidence", () => {
  test.each(NAMES)("$job: the opening and the $operation reading are filed at the receipts Python names", ({ job, operation, opening, task }) => {
    const named = nameControlOpening(job, RUN);

    expect(named.receipt).toBe(opening);
    expect(nameControlTask(named, operation).receipt).toBe(task);
  });

  test("an opening carries its job as its task, and a task reading carries no job and the recorder's producer", () => {
    const opening = nameControlOpening("history", RUN);
    const task = nameControlTask(opening, "corpus-squash");

    expect(opening).toMatchObject({ date: "2026-12-22", ledger: "host-fingerprint", writer: {
      run_id: "2026-12-22-17", attempt: 2, job: "history", pipeline_name: "gardener", task_name: "history", shard: 0,
      producer: "telemetry.silicon", git_sha: REVISION,
    } });
    expect(task).toMatchObject({ date: "2026-12-22", ledger: "task-performance", writer: {
      run_id: "2026-12-22-17", attempt: 2, job: null, pipeline_name: "gardener", task_name: "corpus-squash", shard: 0,
      producer: "host-probes", git_sha: REVISION,
    } });
  });

  test("an opening's receipt is named for its job alone, never for its pipeline as another tool's rule would", () => {
    // The Council runner names every receipt `<pipeline>-<task>-...`; the Python verifier this one must satisfy does not.
    expect(nameControlOpening("plan", RUN).receipt).not.toContain("gardener-plan-0-host-fingerprint");
    expect(nameControlOpening("plan", RUN).receipt).toBe("machine-receipts/2026-12-22/plan-0-host-fingerprint.json");
  });

  test("the bundle of each job and attempt is one artifact name", () => {
    expect(CONTROL_JOBS.map(job => nameControlArtifact(job, "2026-12-22-17", 2))).toEqual([
      "gardener-fingerprint-plan-2026-12-22-17-2",
      "gardener-fingerprint-history-2026-12-22-17-2",
      "gardener-fingerprint-publish-fingerprints-2026-12-22-17-2",
    ]);
  });

  test("the day is the run id's, so a run that crosses midnight and a leap day keep theirs", () => {
    expect(nameControlOpening("plan", { ...RUN, run_id: "2026-12-31-9" }).date).toBe("2026-12-31");
    expect(nameControlOpening("plan", { ...RUN, run_id: "2028-02-29-5" }).receipt).toBe("machine-receipts/2028-02-29/plan-0-host-fingerprint.json");
    expect(nameRawScope("task-performance", "2028-02-29")).toBe("state/raw/task-performance/2028/02/29");
    expect(nameRawScope("host-fingerprint", "2026-12-22")).toBe("state/raw/host-fingerprint/2026/12/22");
  });

  test("every operation belongs to exactly one job", () => {
    expect(Object.keys(CONTROL_OPERATIONS_OF).sort()).toEqual([...CONTROL_JOBS].sort());
    expect(Object.values(CONTROL_OPERATIONS_OF).flat().sort()).toEqual([...CONTROL_OPERATIONS].sort());
  });
});

describe("a run no runner could have", () => {
  test.each([
    ["a calendar day that does not exist", { ...RUN, run_id: "2026-02-30-1" }],
    ["a month that does not exist", { ...RUN, run_id: "2026-13-01-1" }],
    ["a run id with no run number", { ...RUN, run_id: "2026-12-22" }],
    ["an attempt of zero", { ...RUN, attempt: 0 }],
    ["an attempt that is not whole", { ...RUN, attempt: 1.5 }],
    ["a revision that is not 40 lowercase hexadecimal digits", { ...RUN, revision: REVISION.toUpperCase() }],
  ])("%s is refused", (_name, run) => {
    expect(() => nameControlOpening("plan", run)).toThrow();
  });

  test("an artifact is not named for a run id or an attempt no run has", () => {
    expect(() => nameControlArtifact("plan", "../2026-12-22-17", 1)).toThrow();
    expect(() => nameControlArtifact("plan", "2026-12-22-17", 0)).toThrow();
  });
});
