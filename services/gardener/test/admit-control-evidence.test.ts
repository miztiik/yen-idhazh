/** Does an append admit exactly the files the jobs it names uploaded, whole and as their receipts hashed them, and refuse by the check that failed, naming the job? */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { admitNamedControlEvidence, admitOwnControlEvidence } from "../src/admit-control-evidence";
import type { AdmittedControlFile } from "../src/admit-control-evidence";
import { ControlAdmissionRefusal } from "../src/declare-control-admission-refusal";
import { nameControlArtifact } from "../src/name-control-evidence";
import type { ControlRun } from "../src/name-control-evidence";
import { loadControlRegistry } from "../src/read-control-evidence";
import type { ControlRegistry } from "../src/read-control-evidence";
import { buildIncoming, CONTROL_RUN_ID, fillBundle, writeNativeJobs } from "./build-append-evidence";
import type { NativeJobEvidence } from "./build-append-evidence";
import { addToBundle, sha256Of, writeTaskReading, writeUnlinkedTask } from "./build-control-evidence";
import { COMMITTED_CONFIG, makeCheckoutRoot, removeCheckoutRoots, REVISION } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

// This job is in the second attempt of its run, so an uploading job may have run in attempt 1 or 2.
const RUN: ControlRun = { run_id: CONTROL_RUN_ID, attempt: 2, revision: REVISION };
const OTHER_RUN_ID = "2026-11-30-18";

let registry: ControlRegistry;
let plan1: NativeJobEvidence;
let plan2: NativeJobEvidence;
let history1: NativeJobEvidence;
let history2: NativeJobEvidence;
let append: NativeJobEvidence;
let failedAppend: NativeJobEvidence;
let otherRun: NativeJobEvidence;

beforeAll(async () => {
  registry = await loadControlRegistry(COMMITTED_CONFIG);
  const history = [{ operation: "check-history-eligibility", outcome: "success" }, { operation: "corpus-squash", outcome: "success" }] as const;
  [plan1, plan2, history1, history2, append, failedAppend, otherRun] = await writeNativeJobs([
    { job: "plan", attempt: 1, tasks: [{ operation: "plan", outcome: "success" }] },
    { job: "plan", attempt: 2, tasks: [{ operation: "plan", outcome: "success" }] },
    { job: "history", attempt: 1, tasks: history },
    { job: "history", attempt: 2, tasks: history },
    { job: "publish-fingerprints", attempt: 2, tasks: [{ operation: "prepare-control-append", outcome: "success" }] },
    { job: "publish-fingerprints", attempt: 2, tasks: [{ operation: "prepare-control-append", outcome: "error" }] },
    { job: "plan", attempt: 1, run_id: OTHER_RUN_ID, tasks: [{ operation: "plan", outcome: "success" }] },
  ]) as [NativeJobEvidence, NativeJobEvidence, NativeJobEvidence, NativeJobEvidence, NativeJobEvidence, NativeJobEvidence, NativeJobEvidence];
}, 180_000);

// The paths a runner's files land at, in the order its bundle is read: the opening, then each operation.
const pathsOf = (evidence: NativeJobEvidence) =>
  [`state/${evidence.openingEvidence.file.path}`, ...evidence.tasks.map(task => `state/${task.evidence.file.path}`)];
const artifactOf = (incoming: string, evidence: NativeJobEvidence) =>
  join(incoming, nameControlArtifact(evidence.job, evidence.opening.writer.run_id, evidence.attempt));

type Named = { plan: number | null; history: number | null };
const admit = (incoming: string, attempts: Named, head = REVISION) => admitNamedControlEvidence({ incoming, head, run: RUN, attempts, registry });

async function refusalOf(attempt: Promise<unknown>): Promise<{ id: string; job: string | null }> {
  const error = await attempt.then(() => undefined, (caught: unknown) => caught);
  if (!(error instanceof ControlAdmissionRefusal)) throw new Error("Expected a control admission refusal", { cause: error });
  return { id: error.id, job: error.job };
}

async function editReceipt(path: string, change: (document: Record<string, unknown>) => void): Promise<void> {
  const document = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  change(document);
  await writeFile(path, JSON.stringify(document));
}

describe("the evidence of the jobs a run names", () => {
  test("is every file of each named job, in job order, each whole and with the bytes its receipt hashed", async () => {
    const incoming = await buildIncoming([{ evidence: plan1 }, { evidence: history2 }]);

    const files = await admit(incoming, { plan: 1, history: 2 });

    expect(files.map(file => [file.job, file.path])).toEqual([...pathsOf(plan1).map(path => ["plan", path]), ...pathsOf(history2).map(path => ["history", path])]);
    for (const file of files) {
      expect(file.sha256).toBe(sha256Of(await readFile(join(artifactOf(incoming, file.job === "plan" ? plan1 : history2), file.path))));
      expect(file.sha256).toBe(sha256Of(file.bytes));
    }
  });

  test("is found at the top of the download when exactly one job is named, as a download of one artifact leaves it", async () => {
    const incoming = await buildIncoming([{ evidence: history1 }], "flat");

    const files = await admit(incoming, { plan: null, history: 1 });

    expect(files.map(file => file.path)).toEqual(pathsOf(history1));
  });

  test("is nothing at all when no job is named, and the download need not exist", async () => {
    expect(await admit(join(await makeCheckoutRoot(), "no-such-download"), { plan: null, history: null })).toEqual([]);
  });

  test("includes a runner that stopped before its last operation: the files it uploaded are the files that land", async () => {
    const incoming = await buildIncoming([{ evidence: history1, fill: { tasks: [0] } }]);

    const files = await admit(incoming, { plan: null, history: 1 });

    expect(files.map(file => file.path)).toEqual(pathsOf(history1).slice(0, 2));
  });

  test("includes a runner that kept its opening and no reading: the opening lands alone", async () => {
    const incoming = await buildIncoming([{ evidence: plan1, fill: { tasks: [] } }]);

    const files = await admit(incoming, { plan: 1, history: null });

    expect(files.map(file => file.path)).toEqual(pathsOf(plan1).slice(0, 1));
  });

  test("includes a reading that links to no opening when the runner took none", async () => {
    const task = plan1.tasks[0]?.expected;
    if (task === undefined) throw new Error("The plan evidence has its one task");
    const unlinked = await writeUnlinkedTask(task);
    const incoming = join(await makeCheckoutRoot(), "incoming");
    const path = await addToBundle(join(incoming, nameControlArtifact("plan", CONTROL_RUN_ID, 1)), unlinked, task);

    const files = await admit(incoming, { plan: 1, history: null });

    expect(files.map(file => file.path)).toEqual([path]);
  });
});

describe("the evidence of a run is refused, naming the check and the job, when", () => {
  type Refusal = [name: string, expected: { id: string; job: string | null }, run: () => Promise<unknown>];
  const refusals: Refusal[] = [
    ["the checkout is not at the revision the run's identities carry", { id: "not-on-revision", job: null },
      async () => admit(await buildIncoming([{ evidence: plan1 }]), { plan: 1, history: null }, "f".repeat(40))],
    ["a job is named with attempt 0", { id: "attempt-outside-run", job: "plan" },
      async () => admit(await buildIncoming([{ evidence: plan1 }]), { plan: 0, history: null })],
    ["a job is named with an attempt past the run's own", { id: "attempt-outside-run", job: "history" },
      async () => admit(await buildIncoming([{ evidence: plan1 }, { evidence: history2 }]), { plan: 1, history: 3 })],
    ["a job's files are at the top of the download beside the folder of its artifact", { id: "layout-mixed", job: "plan" },
      async () => {
        const incoming = await buildIncoming([{ evidence: plan1 }]);
        await fillBundle(incoming, plan1);
        return admit(incoming, { plan: 1, history: null });
      }],
    ["a job's files are at the top of the download while two jobs are named", { id: "layout-mixed", job: "plan" },
      async () => admit(await buildIncoming([{ evidence: plan1 }, { evidence: history2 }], "flat"), { plan: 1, history: 2 })],
    ["a named job has no artifact in the download", { id: "evidence-absent", job: "plan" },
      async () => admit(await buildIncoming([{ evidence: history2 }]), { plan: 1, history: 2 })],
    ["a named job's artifact holds none of its files", { id: "evidence-absent", job: "history" },
      async () => {
        const incoming = await buildIncoming([{ evidence: plan1 }]);
        await mkdir(join(incoming, nameControlArtifact("history", CONTROL_RUN_ID, 2)), { recursive: true });
        return admit(incoming, { plan: 1, history: 2 });
      }],
    ["a receipt names two writes", { id: "receipt-invalid", job: "plan" },
      async () => {
        const incoming = await buildIncoming([{ evidence: plan1 }]);
        await editReceipt(join(artifactOf(incoming, plan1), plan1.opening.receipt), document => { document.writes = { ...(document.writes as object), "state/raw/x": "0".repeat(64) }; });
        return admit(incoming, { plan: 1, history: null });
      }],
    ["a receipt is another job's", { id: "receipt-invalid", job: "plan" },
      async () => {
        const incoming = await buildIncoming([{ evidence: plan1 }]);
        const other = await buildIncoming([{ evidence: history1 }]);
        await writeFile(join(artifactOf(incoming, plan1), plan1.opening.receipt), await readFile(join(artifactOf(other, history1), history1.opening.receipt)));
        return admit(incoming, { plan: 1, history: null });
      }],
    ["a receipt is the evidence of another run", { id: "receipt-invalid", job: "plan" },
      async () => {
        const incoming = await buildIncoming([{ evidence: plan1 }]);
        const other = await buildIncoming([{ evidence: otherRun }]);
        await writeFile(join(artifactOf(incoming, plan1), plan1.opening.receipt), await readFile(join(artifactOf(other, otherRun), otherRun.opening.receipt)));
        return admit(incoming, { plan: 1, history: null });
      }],
    ["a receipt is not JSON", { id: "receipt-invalid", job: "history" },
      async () => {
        const incoming = await buildIncoming([{ evidence: history1 }]);
        await writeFile(join(artifactOf(incoming, history1), history1.opening.receipt), "not json");
        return admit(incoming, { plan: null, history: 1 });
      }],
    ["a receipt is stamped with an older version of the receipt contract", { id: "receipt-invalid", job: "plan" },
      async () => {
        const incoming = await buildIncoming([{ evidence: plan1 }]);
        await editReceipt(join(artifactOf(incoming, plan1), plan1.opening.receipt), document => { document.version = "2026-10-08"; });
        return admit(incoming, { plan: 1, history: null });
      }],
    ["a receipt names a file in another day", { id: "outside-admitted-day", job: "plan" },
      async () => {
        const incoming = await buildIncoming([{ evidence: plan1 }]);
        await editReceipt(join(artifactOf(incoming, plan1), plan1.opening.receipt), document => {
          const [[path, sha256]] = Object.entries(document.writes as Record<string, string>) as [[string, string]];
          document.writes = { [path.replace("/2026/11/30/", "/2026/11/29/")]: sha256 };
        });
        return admit(incoming, { plan: 1, history: null });
      }],
    ["a file's bytes are not the ones its receipt hashed", { id: "bytes-changed", job: "history" },
      async () => {
        const incoming = await buildIncoming([{ evidence: history1 }]);
        const path = join(artifactOf(incoming, history1), pathsOf(history1)[1] ?? "");
        await writeFile(path, Buffer.concat([await readFile(path), Buffer.from("x")]));
        return admit(incoming, { plan: null, history: 1 });
      }],
    ["a file is an older attempt's, passed as a fresh one", { id: "file-invalid", job: "plan" },
      async () => {
        const incoming = join(await makeCheckoutRoot(), "incoming");
        // The second try's receipt names the first try's file: its path and its identity are the first try's.
        await addToBundle(artifactOf(incoming, plan2), plan1.openingEvidence, plan2.opening);
        return admit(incoming, { plan: 2, history: null });
      }],
    ["a task reading links to an opening that is not there", { id: "host-link", job: "plan" },
      async () => {
        const incoming = await buildIncoming([{ evidence: plan1 }]);
        await rm(join(artifactOf(incoming, plan1), plan1.opening.receipt));
        return admit(incoming, { plan: 1, history: null });
      }],
  ];

  test.each(refusals)("%s", async (_name, expected, run) => {
    expect(await refusalOf(run())).toEqual(expected);
  });
});

describe("the evidence of the appending job itself", () => {
  const admitOwn = (bundle: string, held: readonly AdmittedControlFile[] = []) => admitOwnControlEvidence({ bundle, run: RUN, registry, held });
  const ownBundle = async (evidence: NativeJobEvidence, only: Parameters<typeof fillBundle>[2] = {}) => {
    const bundle = join(await makeCheckoutRoot(), "control");
    await fillBundle(bundle, evidence, only);
    return bundle;
  };

  test("is its opening and its completed reading, each whole", async () => {
    const files = await admitOwn(await ownBundle(append));

    expect(files.map(file => [file.job, file.path])).toEqual(pathsOf(append).map(path => ["publish-fingerprints", path]));
  });

  test("is its reading alone when the runner took no opening, and the reading links to none", async () => {
    const task = append.tasks[0]?.expected;
    if (task === undefined) throw new Error("The append evidence has its one task");
    const bundle = join(await makeCheckoutRoot(), "control");
    const path = await addToBundle(bundle, await writeUnlinkedTask(task), task);

    expect((await admitOwn(bundle)).map(file => file.path)).toEqual([path]);
  });

  test("is its opening alone when the job kept an opening and no reading, as the Python appender lands it", async () => {
    const files = await admitOwn(await ownBundle(append, { tasks: [] }));

    expect(files.map(file => [file.job, file.path])).toEqual(pathsOf(append).slice(0, 1).map(path => ["publish-fingerprints", path]));
  });

  test("is nothing when the job kept no bundle", async () => {
    expect(await admitOwn(join(await makeCheckoutRoot(), "no-such-bundle"))).toEqual([]);
  });

  test("is refused when its reading is not a completed one", async () => {
    expect(await refusalOf(admitOwn(await ownBundle(failedAppend)))).toEqual({ id: "preparation-not-completed", job: "publish-fingerprints" });
  });

  test("is refused when its reading is not a completed one, though the runner took no opening", async () => {
    const task = append.tasks[0]?.expected;
    if (task === undefined) throw new Error("The append evidence has its one task");
    const bundle = join(await makeCheckoutRoot(), "control");
    await addToBundle(bundle, await writeTaskReading(task, { task_kind: "workflow-task", outcome: "error", elapsed_ms: 1.25, host_unit_id: null }), task);

    expect(await refusalOf(admitOwn(bundle))).toEqual({ id: "preparation-not-completed", job: "publish-fingerprints" });
  });

  test("is refused when its reading is not linked to the opening beside it", async () => {
    const task = append.tasks[0]?.expected;
    if (task === undefined) throw new Error("The append evidence has its one task");
    const bundle = await ownBundle(append, { tasks: [] });
    await addToBundle(bundle, await writeUnlinkedTask(task), task);

    expect(await refusalOf(admitOwn(bundle))).toEqual({ id: "host-link", job: "publish-fingerprints" });
  });

  test("is refused when its reading links to an opening that is not there", async () => {
    const bundle = await ownBundle(append);
    await rm(join(bundle, append.opening.receipt));

    expect(await refusalOf(admitOwn(bundle))).toEqual({ id: "host-link", job: "publish-fingerprints" });
  });

  test("is refused when a file's bytes are not the ones its receipt hashed", async () => {
    const bundle = await ownBundle(append);
    const path = join(bundle, pathsOf(append)[0] ?? "");
    await writeFile(path, Buffer.concat([await readFile(path), Buffer.from("x")]));

    expect(await refusalOf(admitOwn(bundle))).toEqual({ id: "bytes-changed", job: "publish-fingerprints" });
  });

  test("is refused when one of its files would land at a path the named evidence already holds", async () => {
    const held = [{ job: "plan", path: pathsOf(append)[1] ?? "", sha256: "0".repeat(64), bytes: new Uint8Array() }] satisfies AdmittedControlFile[];

    expect(await refusalOf(admitOwn(await ownBundle(append), held))).toEqual({ id: "duplicate-path", job: "publish-fingerprints" });
  });
});
