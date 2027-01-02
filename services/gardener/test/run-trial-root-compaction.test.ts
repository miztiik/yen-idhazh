/** Does a compaction of trial roots pack each root under its own ledger folders, in order, and stop at the first root that needs another wake? */
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { COMPACTION_TASK } from "../src/run-compaction";
import { buildDeclaration } from "./build-gardener-config";
import { declare, plantGarden, rowsByTask, runGarden } from "./build-shard-garden";
import { removeCheckouts } from "./make-checkout";
import { fileRecord } from "./write-gardener-record";

afterAll(removeCheckouts);

const TRIAL_ROOTS = ["a", "b", "c"].map(name => `pipeline-tests/${name}`);
const TRIAL = buildDeclaration("compaction", "active", {
  state_roots: TRIAL_ROOTS.map(trial => `state/${trial}`),
  owns: TRIAL_ROOTS.flatMap(trial => [`state/raw/${trial}/gardener`, `state/compact/${trial}/gardener`]),
  max_periods_per_run: 2, monthly_window: { unit: "forever" },
});

const dayFileOf = (trial: string, day: string): string => `state/compact/pipeline-tests/${trial}/gardener/daily/${day.replaceAll("-", "/")}.parquet`;

describe("a compaction of trial roots", () => {
  test("packs each root in turn until one needs another wake, and records the passes as one", async () => {
    const root = await plantGarden();
    const onDisk = (path: string): boolean => existsSync(join(root, ...path.split("/")));
    const first = await fileRecord(root, "2026-09-24", {}, { trial: "pipeline-tests/a" });
    const older = await fileRecord(root, "2026-09-23", {}, { trial: "pipeline-tests/b" });
    const newer = await fileRecord(root, "2026-09-25", {}, { trial: "pipeline-tests/b" });
    const untouched = await fileRecord(root, "2026-09-24", {}, { trial: "pipeline-tests/c" });

    const { run } = await runGarden(root, declare({ "compact-trial": TRIAL }), ["compact-trial"], {
      tables: { named: {}, shared: { compaction: COMPACTION_TASK } },
    });

    if (run.check !== null) throw new Error(`the shard was refused: ${run.check.id}`);
    expect([first, older, newer, untouched].map(onDisk)).toEqual([false, false, true, true]);
    expect([onDisk(dayFileOf("a", "2026-09-24")), onDisk(dayFileOf("b", "2026-09-23"))]).toEqual([true, true]);
    expect([onDisk("state/compact/pipeline-tests/c"), onDisk("state/compact/gardener")]).toEqual([false, false]);
    expect(run.deleted).toEqual([first, older].sort());
    // Root a takes its two days due, and root b two of its three: the third waits, and root c waits with it. Seen
    // counts the raw day folders each root listed and the raw files it read, one and one in a, two and one in b.
    expect(run.finished).toMatchObject([{
      task: "compact-trial", outcome: "ceiling", stopped_because: "ceiling", resume_from: "2026-09-25", fault: null, seen: 5, selected: 2,
      periods: {
        days_packed: ["2026-09-24", "2026-09-23"], empty_periods: ["2026-09-25", "2026-09-24"], daily_mark: "2026-09-25",
      },
    }]);
    // Root c was never read, so no total is recorded.
    expect((await rowsByTask(root, run.record))["compact-trial"]?.stored_bytes).toBeNull();
  });

  test("records the bytes of every root's compact files added up, once each root was read", async () => {
    const root = await plantGarden();
    const trials = ["a", "b", "c"];
    for (const trial of trials) await fileRecord(root, "2026-09-24", {}, { trial: `pipeline-tests/${trial}` });

    const { run } = await runGarden(root, declare({ "compact-trial": TRIAL }), ["compact-trial"], {
      tables: { named: {}, shared: { compaction: COMPACTION_TASK } },
    });

    if (run.check !== null) throw new Error(`the shard was refused: ${run.check.id}`);
    const sizes = await Promise.all(trials.map(async trial => (await stat(join(root, ...dayFileOf(trial, "2026-09-24").split("/")))).size));
    expect((await rowsByTask(root, run.record))["compact-trial"]?.stored_bytes).toBe(sizes.reduce((total, size) => total + size, 0));
  });
});
