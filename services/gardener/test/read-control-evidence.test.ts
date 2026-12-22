/** Does one control receipt admit exactly the file it names, and does each check refuse it by its own closed id? */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, copyFile, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { retainVerifiedLedgerFile } from "@idhazh/ledger-file-writer";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { CONTROL_TASK_PRODUCER } from "../src/name-control-evidence";
import { ControlEvidenceRefusal, loadControlRegistry, readControlReceipt, verifyControlFile } from "../src/read-control-evidence";
import type { ControlCheckId, ControlRegistry } from "../src/read-control-evidence";
import { addToBundle, buildReceipt, sha256Of, writeNativeEvidence, writeReceipt, writeTaskReading, writeUnlinkedTask } from "./build-control-evidence";
import type { NativeEvidence } from "./build-control-evidence";
import { COMMITTED_CONFIG, makeCheckoutRoot, removeCheckoutRoots } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

const RUN_ID = "2026-12-22-17";
const NO_UNIT = "00000000-0000-5000-8000-000000000000";
const ZEROS = "0".repeat(64);
let first: NativeEvidence;
let retry: NativeEvidence;
let history: NativeEvidence;
let unlinked: Awaited<ReturnType<typeof writeUnlinkedTask>>;
let registry: ControlRegistry;

// Real native files, written once by the host listener's own handlers: the plan runner's two tries and the history runner's.
beforeAll(async () => {
  registry = await loadControlRegistry(COMMITTED_CONFIG);
  const written = await writeNativeEvidence([
    { job: "plan", operation: "plan", run_id: RUN_ID, attempt: 1, outcome: "success" },
    { job: "plan", operation: "plan", run_id: RUN_ID, attempt: 2, outcome: "success" },
    { job: "history", operation: "check-history-eligibility", run_id: RUN_ID, attempt: 1, outcome: "error" },
  ]);
  [first, retry, history] = [written[0]!, written[1]!, written[2]!];
  unlinked = await writeUnlinkedTask(first.task);
}, 180_000);

const openingPath = (evidence: NativeEvidence) => `state/${evidence.openingFile.path}`;
const taskPath = (evidence: NativeEvidence) => `state/${evidence.taskFile.path}`;
// The same folder and a file id one digit away: a name no writer made.
const nextFileId = (path: string) => path.replace(/([0-9a-f])\.parquet$/, (_, digit: string) => `${digit === "0" ? "1" : "0"}.parquet`);

/** A bundle as the plan job keeps it: both receipts, both files. */
async function bundleOf(evidence: NativeEvidence): Promise<string> {
  const root = await makeCheckoutRoot();
  await addToBundle(root, { stateRoot: evidence.stateRoot, file: evidence.openingFile }, evidence.opening);
  await addToBundle(root, { stateRoot: evidence.stateRoot, file: evidence.taskFile }, evidence.task);
  return root;
}

async function refusalOf(attempt: Promise<unknown>): Promise<ControlCheckId> {
  const error = await attempt.then(() => undefined, (thrown: unknown) => thrown);
  if (!(error instanceof ControlEvidenceRefusal)) throw new Error("Expected a control evidence refusal", { cause: error });
  // The message is fixed wording around the id: no text of the file or the receipt can be in it.
  expect(error.message).toBe(`Control evidence refused (${error.id})`);
  return error.id;
}

describe("a receipt a bundle keeps", () => {
  test("admits the opening and the task it names, each at the path its identity makes, and links them", async () => {
    const root = await bundleOf(first);

    const opening = await readControlReceipt({ root, file: first.opening, registry });
    const task = await readControlReceipt({ root, file: first.task, registry, hostUnit: opening?.envelope.unit_id ?? null });

    expect(opening?.path).toBe(openingPath(first));
    expect(opening?.path).toMatch(/^state\/raw\/host-fingerprint\/2026\/12\/22\/[0-9a-f-]{36}\.parquet$/);
    expect(opening?.sha256).toBe(sha256Of(await readFile(join(root, openingPath(first)))));
    expect(opening?.row).toMatchObject({ date: "2026-12-22", run_id: RUN_ID, job: "plan", pipeline_name: "gardener", task_name: "plan", shard: 0 });
    expect(task?.path).toBe(taskPath(first));
    expect(task?.row).toMatchObject({ date: "2026-12-22", run_id: RUN_ID, task_name: "plan", task_kind: "workflow-task", outcome: "success" });
    expect(task?.row).toMatchObject({ host_unit_id: opening?.envelope.unit_id });
  });

  test("has nothing to admit where a runner kept no receipt, and that is not a refusal", async () => {
    expect(await readControlReceipt({ root: await makeCheckoutRoot(), file: first.opening, registry })).toBeUndefined();
    expect(await readControlReceipt({ root: join(await makeCheckoutRoot(), "no-such-bundle"), file: first.opening, registry })).toBeUndefined();
  });

  type Refusal = [name: string, id: ControlCheckId, run: (root: string) => Promise<unknown>];
  // The names are computed when the case runs: the native files do not exist until the suite has started.
  const openingReceiptNaming = (writes: () => Record<string, string> | Promise<Record<string, string>>, extra: Record<string, unknown> = {}) => async (root: string) => {
    await writeReceipt(root, first.opening, { ...buildReceipt(first.opening, await writes()), ...extra });
    return readControlReceipt({ root, file: first.opening, registry });
  };
  const refusals: Refusal[] = [
    ["bytes that are not the ones the receipt hashed", "bytes-changed", async root => {
      await writeFile(join(root, openingPath(first)), Buffer.concat([await readFile(join(root, openingPath(first))), Buffer.from("x")]));
      return readControlReceipt({ root, file: first.opening, registry });
    }],
    ["an older try's file passed as a fresh one", "file-invalid", async root => {
      await addToBundle(root, { stateRoot: first.stateRoot, file: first.openingFile }, retry.opening);
      return readControlReceipt({ root, file: retry.opening, registry });
    }],
    ["a receipt that names another attempt's identity", "receipt-invalid", root => readControlReceipt({ root, file: retry.opening, registry })],
    ["a receipt that names another job's identity", "receipt-invalid", async root => {
      await writeReceipt(root, first.opening, buildReceipt(history.opening, { [openingPath(first)]: ZEROS }));
      return readControlReceipt({ root, file: first.opening, registry });
    }],
    ["a receipt that names two writes", "receipt-invalid", openingReceiptNaming(() => ({ [openingPath(first)]: ZEROS, [nextFileId(openingPath(first))]: ZEROS }))],
    ["a receipt that names no write", "receipt-invalid", openingReceiptNaming(() => ({}))],
    ["a path in another day", "outside-admitted-day", openingReceiptNaming(() => ({ [openingPath(first).replace("/22/", "/21/")]: ZEROS }))],
    ["a path in another ledger", "outside-admitted-day", openingReceiptNaming(() => ({ [taskPath(first)]: ZEROS }))],
    ["a path in the compact tree", "outside-admitted-day", openingReceiptNaming(() => ({ [openingPath(first).replace("state/raw/", "state/compact/")]: ZEROS }))],
    ["a path that climbs out of its day", "receipt-invalid", openingReceiptNaming(() => ({ "state/raw/host-fingerprint/2026/12/22/../22/x.parquet": ZEROS }))],
    ["a receipt of an older stamp", "receipt-invalid", async root => {
      await writeReceipt(root, first.opening, buildReceipt(first.opening, { [openingPath(first)]: ZEROS }, "2026-10-08"));
      return readControlReceipt({ root, file: first.opening, registry });
    }],
    ["a receipt with a key it does not declare", "receipt-invalid", openingReceiptNaming(() => ({ [openingPath(first)]: ZEROS }), { permission: "publish" })],
    ["a receipt that is not JSON", "receipt-invalid", async root => {
      await writeFile(join(root, first.opening.receipt), "not json");
      return readControlReceipt({ root, file: first.opening, registry });
    }],
    ["a file the receipt names and the bundle lacks", "file-invalid", openingReceiptNaming(() => ({ [nextFileId(openingPath(first))]: ZEROS }))],
    ["bytes of no ledger file that the receipt hashed honestly", "file-invalid", async root => {
      const garbage = Buffer.from("these bytes are not a ledger file");
      await writeFile(join(root, openingPath(first)), garbage);
      return openingReceiptNaming(() => ({ [openingPath(first)]: sha256Of(garbage) }))(root);
    }],
    ["the right file under another file id", "file-invalid", async root => {
      const renamed = nextFileId(openingPath(first));
      await copyFile(join(root, openingPath(first)), join(root, renamed));
      return openingReceiptNaming(async () => ({ [renamed]: sha256Of(await readFile(join(root, renamed))) }))(root);
    }],
    ["the task's file filed in the opening's own folder", "file-invalid", async root => {
      const moved = `${dirname(openingPath(first))}/${taskPath(first).split("/").at(-1)}`;
      await mkdir(dirname(join(root, moved)), { recursive: true });
      await copyFile(join(root, taskPath(first)), join(root, moved));
      return openingReceiptNaming(async () => ({ [moved]: sha256Of(await readFile(join(root, moved))) }))(root);
    }],
    ["the right file in a folder below its day", "file-invalid", async root => {
      const name = openingPath(first).split("/").at(-1)!;
      const deeper = `${dirname(openingPath(first))}/below/${name}`;
      await mkdir(dirname(join(root, deeper)), { recursive: true });
      await copyFile(join(root, openingPath(first)), join(root, deeper));
      return openingReceiptNaming(async () => ({ [deeper]: sha256Of(await readFile(join(root, deeper))) }))(root);
    }],
  ];

  test.each(refusals)("%s is refused as %s", async (_name, id, run) => {
    expect(await refusalOf(run(await bundleOf(first)))).toBe(id);
  });

  test("the opening's file named by the task's receipt is refused by the folder it sits in", async () => {
    const root = await bundleOf(first);
    await writeReceipt(root, first.task, buildReceipt(first.task, { [openingPath(first)]: ZEROS }));

    expect(await refusalOf(readControlReceipt({ root, file: first.task, registry, hostUnit: null }))).toBe("outside-admitted-day");
  });

  test("a bundle whose state folder is a link is refused, as no file is read through one", async () => {
    const root = await bundleOf(first);
    const elsewhere = await bundleOf(first);
    await rm(join(root, "state"), { recursive: true, force: true });
    await symlink(join(elsewhere, "state"), join(root, "state"), "junction");

    expect(await refusalOf(readControlReceipt({ root, file: first.opening, registry }))).toBe("file-invalid");
  });

  // Where there are no execute bits (Windows), no file has one; the Python verifier refuses one on every other platform.
  test.skipIf(process.platform === "win32")("a file that is executable is refused, as a data file never is", async () => {
    const root = await bundleOf(first);
    await chmod(join(root, openingPath(first)), 0o755);

    expect(await refusalOf(readControlReceipt({ root, file: first.opening, registry }))).toBe("file-invalid");
  });

  test("a task reading of another kind than a workflow task is refused as the wrong file", async () => {
    const judged = await writeTaskReading(first.task, { task_kind: "judge", subject_id: "plan-judge", outcome: "success", elapsed_ms: 1.25, host_unit_id: null });
    const root = await makeCheckoutRoot();
    await addToBundle(root, judged, first.task);

    expect(await refusalOf(readControlReceipt({ root, file: first.task, registry, hostUnit: null }))).toBe("file-invalid");
  });
});

describe("the link between a task reading and its opening", () => {
  test("is the opening's unit, and nothing else", async () => {
    const root = await bundleOf(first);
    const unit = (await readControlReceipt({ root, file: first.opening, registry }))?.envelope.unit_id;
    expect(unit).toMatch(/^[0-9a-f-]{36}$/);

    expect(await refusalOf(readControlReceipt({ root, file: first.task, registry, hostUnit: null }))).toBe("host-link");
    expect(await refusalOf(readControlReceipt({ root, file: first.task, registry, hostUnit: NO_UNIT }))).toBe("host-link");
    expect((await readControlReceipt({ root, file: first.task, registry, hostUnit: unit ?? null }))?.path).toBe(taskPath(first));
  });

  test("is no unit at all for a reading filed with no opening, and an opening's unit then refuses it", async () => {
    const root = await makeCheckoutRoot();
    await addToBundle(root, unlinked, first.task);

    expect((await readControlReceipt({ root, file: first.task, registry, hostUnit: null }))?.row).toMatchObject({ host_unit_id: null });
    expect(await refusalOf(readControlReceipt({ root, file: first.task, registry, hostUnit: NO_UNIT }))).toBe("host-link");
  });

  test("is a question every task reading must be asked: asking none is a programming error, not an admission", async () => {
    await expect(readControlReceipt({ root: await bundleOf(first), file: first.task, registry })).rejects.toThrow(TypeError);
  });
});

describe("the producer's own check of a copy it retains", () => {
  test("admits the copy it verified, and a refused copy leaves no file behind", async () => {
    const accepted = await makeCheckoutRoot();
    const saved = await retainVerifiedLedgerFile({
      stateRoot: first.stateRoot, outputRoot: join(accepted, "state"), receipt: first.openingFile,
      verify: () => verifyControlFile({ root: accepted, path: openingPath(first), file: first.opening, registry }),
    });
    expect(saved.target_path).toBe(openingPath(first));
    expect(await Bun.file(join(accepted, openingPath(first))).exists()).toBe(true);

    const refused = await makeCheckoutRoot();
    const outcome = retainVerifiedLedgerFile({
      stateRoot: first.stateRoot, outputRoot: join(refused, "state"), receipt: first.openingFile,
      verify: () => verifyControlFile({ root: refused, path: openingPath(first), file: retry.opening, registry }),
    });
    expect(await refusalOf(outcome)).toBe("file-invalid");
    expect(await Bun.file(join(refused, openingPath(first))).exists()).toBe(false);
  });
});

test("the task producer is the one the recorder files its readings under", () => {
  expect(CONTROL_TASK_PRODUCER).toBe(TASK_PERFORMANCE_PRODUCER);
});
