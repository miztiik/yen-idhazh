/** Does a verified machine file become a bundle file with the receipt the verifier looks for, and does a file that fails the check leave nothing behind? */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { nameControlTask } from "../src/name-control-evidence";
import { retainControlEvidence } from "../src/retain-control-evidence";
import { ControlEvidenceRefusal, loadControlRegistry, readControlReceipt } from "../src/read-control-evidence";
import type { ControlRegistry } from "../src/read-control-evidence";
import { sha256Of, writeNativeEvidence } from "./build-control-evidence";
import type { NativeEvidence } from "./build-control-evidence";
import { COMMITTED_CONFIG, makeCheckoutRoot, removeCheckoutRoots } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

let evidence: NativeEvidence;
let registry: ControlRegistry;

// The files of one plan run, written by the real native handlers into a state root of their own.
beforeAll(async () => {
  registry = await loadControlRegistry(COMMITTED_CONFIG);
  const written = await writeNativeEvidence([{ job: "plan", operation: "plan", run_id: "2026-12-22-17", attempt: 1, outcome: "success" }]);
  evidence = written[0]!;
}, 120_000);

const exists = (path: string) => stat(path).then(() => true, () => false);

async function retain(bundleRoot: string, changes: Partial<Parameters<typeof retainControlEvidence>[0]> = {}) {
  return retainControlEvidence({
    stateRoot: evidence.stateRoot, bundleRoot, registry, opening: evidence.opening, task: evidence.task,
    files: [evidence.openingFile, evidence.taskFile], hostUnitId: evidence.openingFile.unit_id ?? null, ...changes,
  });
}

describe("the files of a run kept in a bundle", () => {
  test("are the bytes the machine wrote, each with a receipt that names the one file and its digest and that the verifier admits", async () => {
    const bundle = join(await makeCheckoutRoot(), "control");

    await retain(bundle);

    for (const [file, written] of [[evidence.opening, evidence.openingFile], [evidence.task, evidence.taskFile]] as const) {
      const kept = await readFile(join(bundle, "state", written.path));
      expect(sha256Of(kept)).toBe(sha256Of(await readFile(join(evidence.stateRoot, written.path))));
      expect(JSON.parse(await readFile(join(bundle, file.receipt), "utf8"))).toEqual({
        version: "2026-10-09", identity: file.writer, writes: { [`state/${written.path}`]: sha256Of(kept) },
      });
    }
    const opening = await readControlReceipt({ root: bundle, file: evidence.opening, registry });
    expect((await readControlReceipt({ root: bundle, file: evidence.task, registry, hostUnit: opening?.envelope.unit_id ?? null }))?.path)
      .toBe(`state/${evidence.taskFile.path}`);
  });

  test("keep nothing, not even the bundle folder, when there is no file to keep", async () => {
    const bundle = join(await makeCheckoutRoot(), "control");

    await retain(bundle, { files: [] });

    expect(await exists(bundle)).toBe(false);
  });

  test("are kept again as they were, so a retried run does not fail on its own files", async () => {
    const bundle = join(await makeCheckoutRoot(), "control");
    await retain(bundle);
    const before = await readFile(join(bundle, evidence.task.receipt));

    await retain(bundle);

    expect((await readFile(join(bundle, evidence.task.receipt))).equals(before)).toBe(true);
  });

  test("stop at the first that fails the check, leaving the files kept before it, each verified, and nothing of the one that failed", async () => {
    const bundle = join(await makeCheckoutRoot(), "control");
    // The task named for another operation: its file is not the one this run's task is.
    const other = nameControlTask(evidence.opening, "check-history-eligibility");

    await expect(retain(bundle, { task: other })).rejects.toBeInstanceOf(ControlEvidenceRefusal);

    expect(await exists(join(bundle, "state", evidence.openingFile.path))).toBe(true);
    expect(await exists(join(bundle, evidence.opening.receipt))).toBe(true);
    expect(await exists(join(bundle, "state", evidence.taskFile.path))).toBe(false);
    expect(await exists(join(bundle, other.receipt))).toBe(false);
    expect(await exists(join(bundle, evidence.task.receipt))).toBe(false);
  });

  test("are refused when the task reading claims a host link the bundle does not keep, and nothing of it is kept", async () => {
    const bundle = join(await makeCheckoutRoot(), "control");

    await expect(retain(bundle, { files: [evidence.taskFile], hostUnitId: null })).rejects.toMatchObject({ id: "host-link" });

    expect(await exists(join(bundle, "state", evidence.taskFile.path))).toBe(false);
    expect(await exists(join(bundle, evidence.task.receipt))).toBe(false);
  });

  test("are refused when the machine's receipt does not describe the file it names, and nothing of it is kept", async () => {
    const bundle = join(await makeCheckoutRoot(), "control");

    await expect(retain(bundle, { files: [{ ...evidence.openingFile, content_sha256: "0".repeat(64) }] })).rejects.toThrow("does not describe");

    expect(await exists(join(bundle, "state", evidence.openingFile.path))).toBe(false);
    expect(await exists(join(bundle, evidence.opening.receipt))).toBe(false);
  });

  test("are refused when a file belongs to no control ledger", async () => {
    const bundle = join(await makeCheckoutRoot(), "control");

    await expect(retain(bundle, { files: [{ ...evidence.openingFile, path: evidence.openingFile.path.replace("host-fingerprint", "seen") }] }))
      .rejects.toThrow("no control ledger");
  });
});
