/** Does a measured shard land one opening fingerprint and one linked reading for each task in its one commit, and stay the same shard when nothing can be measured? Real git and the real machine listener. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { CurrentTaskPerformanceRowContract } from "@idhazh/common-contracts";
import { verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import { nameShardOpening, nameShardTask } from "../src/name-shard-evidence";
import { loadControlRegistry, verifyControlFile } from "../src/read-control-evidence";
import { buildDeclaration } from "./build-gardener-config";
import { writeMachineConfig, writeServiceConfig } from "./build-gardener-service";
import { fullClone } from "./build-git-sandbox";
import { LANDING_TIMEOUT_MS } from "./build-landing-fixture";
import type { LandingShard } from "./build-landing-fixture";
import { dayFile, ranOf, RUN_ID, ShardWorld, WAKE_DAY } from "./build-shard-world";
import type { Garden } from "./build-shard-world";
import { removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const retention = (folder: string) => buildDeclaration("retention", "active", {
  window: { unit: "days", value: 3 }, lookback: 26, max_deletes_per_run: null, dry_run: false, owns: [folder],
});
const AGED = dayFile("state/old-days", "2026-09-19");
// One task for each word a row can end with: the fixture tasks that raise a cause outside the code, a defect, and none.
const GARDEN: Garden = {
  tasks: { broken: retention("state/broken"), defect: retention("state/defect"), "old-days": retention("state/old-days") },
  state: { [AGED]: "aged\n", "state/broken/.keep": "broken\n", "state/defect/.keep": "defect\n" },
  attempts: 6,
};
const ENDINGS = [["broken", "deferred"], ["defect", "failed"], ["old-days", "done"]];
const HOST_SCOPE = "state/raw/host-fingerprint/2026/09/27/";
const TASK_SCOPE = "state/raw/task-performance/2026/09/27/";

let world: ShardWorld;
beforeAll(async () => { world = await ShardWorld.create(GARDEN); });
afterAll(() => { world.close(); });

/** The route asked to run this shard measured, with the closed codes the Gardener wrote while it answered. */
async function askMeasured(shard: LandingShard) {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...parts: unknown[]) => { lines.push(parts.map(String).join(" ")); };
  try {
    const asked = await world.ask(shard, { startup: { measure: true } });
    const codes = lines.flatMap(line => {
      try { const { code } = JSON.parse(line) as { code?: unknown }; return typeof code === "string" ? [code] : []; } catch { return []; }
    });
    return { reply: ranOf(asked), codes };
  } finally {
    console.error = original;
  }
}

// The files of main's tip commit, the machine files apart from the rest.
function landedBy(shard: LandingShard) {
  const paths = world.world.git(shard.origin, "show", "--name-only", "--format=", "main").trim().split("\n").sort();
  return {
    openings: paths.filter(path => path.startsWith(HOST_SCOPE)),
    readings: paths.filter(path => path.startsWith(TASK_SCOPE)),
    others: paths.filter(path => !path.startsWith(HOST_SCOPE) && !path.startsWith(TASK_SCOPE)),
  };
}

/** A clone of main, the registry its files are read with, and the writer the shard's opening must have. */
async function openEvidence(shard: LandingShard, revision: string, name: string) {
  return {
    root: fullClone(world.world.sandbox, shard.origin, name),
    registry: await loadControlRegistry(join(shard.checkout, "config")),
    opening: nameShardOpening({ run_id: RUN_ID, attempt: 1, revision }, 0),
  };
}

// Each committed reading by the task it names, admitted only as that task's writer's file linked to `hostUnit`.
async function readReadings(held: Awaited<ReturnType<typeof openEvidence>>, paths: readonly string[], hostUnit: string | null) {
  const { root, registry, opening } = held;
  return Object.fromEntries(await Promise.all(paths.map(async path => {
    const bytes = await readFile(join(root, ...path.split("/")));
    const file = await verifyPrivateRawFile(bytes, basename(path, ".parquet"), registry.task, WAKE_DAY, CurrentTaskPerformanceRowContract);
    const task = file.rows[0]?.row.task_name ?? "";
    const verified = await verifyControlFile({ root, path, file: nameShardTask(opening, task), registry, hostUnit });
    return [task, verified.row] as const;
  })));
}

describe("a shard measured under the machine listener", () => {
  test("lands its record, one opening and one reading of each task, linked to it, in one commit, and ends as before", async () => {
    const shard = world.shard();
    await writeServiceConfig(shard.checkout);
    await writeMachineConfig(shard.checkout);
    const revision = world.world.revisionOf(shard);

    const { reply, codes } = await askMeasured(shard);

    expect(codes).toEqual([]);
    expect(reply).toMatchObject({ landing: "landed", stopped_because: null });
    expect(reply.finished.map(each => [each.task, each.outcome])).toEqual(ENDINGS);
    const landed = landedBy(shard);
    expect(landed.others).toEqual([AGED, reply.record ?? ""].sort());
    expect([landed.openings.length, landed.readings.length]).toEqual([1, 3]);
    // The copies placed for the commit are not left in the checkout once it has landed.
    expect([...landed.openings, ...landed.readings].filter(path => existsSync(join(shard.checkout, ...path.split("/"))))).toEqual([]);
    const held = await openEvidence(shard, revision, "evidence-linked");
    const opening = await verifyControlFile({ root: held.root, path: landed.openings[0] ?? "", file: held.opening, registry: held.registry });
    expect(opening.row).toMatchObject({ date: WAKE_DAY, run_id: RUN_ID, pipeline_name: "gardener", job: "run-tasks", task_name: "run-tasks", shard: 0 });
    const rows = await readReadings(held, landed.readings, opening.envelope.unit_id);
    // The CPU and memory of this process are read where Linux offers /proc. A task shorter than one clock tick has no
    // machine busy share, so that cell is not asserted.
    const read = process.platform === "linux" ? expect.any(Number) : null;
    const cells = { task_kind: "workflow-task", worker_cpu_time_ms: read, worker_rss_peak_kib: read, machine_memory_available_min_kib: read };
    expect(Object.keys(rows).sort()).toEqual(["broken", "defect", "old-days"]);
    expect(rows).toMatchObject({
      broken: { outcome: "cancelled", ...cells }, defect: { outcome: "error", ...cells }, "old-days": { outcome: "success", ...cells },
    });
  }, LANDING_TIMEOUT_MS * 2);

  test("with the opening fingerprint switched off lands one unlinked reading for each task and no opening", async () => {
    const shard = world.shard();
    await writeServiceConfig(shard.checkout);
    await writeMachineConfig(shard.checkout, { fingerprint: false });
    const revision = world.world.revisionOf(shard);

    const { reply, codes } = await askMeasured(shard);

    expect(codes).toEqual([]);
    const landed = landedBy(shard);
    expect(landed.others).toEqual([AGED, reply.record ?? ""].sort());
    expect(landed.openings).toEqual([]);
    const rows = await readReadings(await openEvidence(shard, revision, "evidence-unlinked"), landed.readings, null);
    expect(rows).toMatchObject({ broken: { host_unit_id: null }, defect: { host_unit_id: null }, "old-days": { host_unit_id: null } });
  }, LANDING_TIMEOUT_MS * 2);

  test("whose machine listener cannot start lands what an unmeasured shard lands, and says so once", async () => {
    // This checkout has no listener settings, so the listener is never started.
    const shard = world.shard();

    const { reply, codes } = await askMeasured(shard);

    expect(codes).toEqual(["GARDENER_MEASURE_FAILED"]);
    expect(reply).toMatchObject({ landing: "landed", stopped_because: null });
    expect(reply.finished.map(each => [each.task, each.outcome])).toEqual(ENDINGS);
    expect(landedBy(shard)).toEqual({ openings: [], readings: [], others: [AGED, reply.record ?? ""].sort() });
  }, LANDING_TIMEOUT_MS);
});
