/** Do the history job's measured check and rewrite share one opening, and never let measurement change the rewrite's answer? */
import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { nameControlOpening, nameControlTask } from "../src/name-control-evidence";
import { HISTORY_CONTROL_BUNDLE } from "../src/name-history-control-bundle";
import { readOperationBundle } from "./build-control-evidence";
import { buildMeasuredRoot, removeCheckoutRoots, REVISION } from "./build-gardener-service";
import { REAL_GIT_TIMEOUT_MS } from "./build-history-repository";
import type { HistoryFixture } from "./build-history-repository";
import { besideCodeRoot, buildOwnedHistory, CONTROL_ID, MEASURED, readEvidence, runHistoryOwner } from "./drive-history-owner";

// Each case runs two owner processes, and each of them starts a service and a machine listener.
const CASE_TIMEOUT_MS = REAL_GIT_TIMEOUT_MS + 240_000;

let fixture: HistoryFixture | undefined;
afterEach(async () => {
  await fixture?.close();
  fixture = undefined;
});
afterAll(removeCheckoutRoots);

const readBundle = (root: string, operation: "check-history-eligibility" | "squash-main-history") =>
  readOperationBundle(root, HISTORY_CONTROL_BUNDLE, "history", operation, CONTROL_ID);

/** One measured check of an aged history, as the history job runs it before it rewrites, and what the check kept. */
async function runMeasuredCheck() {
  const root = await buildMeasuredRoot();
  const { fixture: held, dataRoot } = await buildOwnedHistory();
  fixture = held;
  const check = await runHistoryOwner("check", held, root, besideCodeRoot(dataRoot), MEASURED);
  expect(check.stdout).toStartWith("due=true\n");
  const checked = await readBundle(root, "check-history-eligibility");
  if (checked.opening === undefined) throw new Error("The check must keep an opening");
  const rewrite = () => runHistoryOwner("rewrite", held, root, besideCodeRoot(dataRoot), MEASURED);
  return { root, rewrite, opening: checked.opening, check: checked.task };
}

describe("the history job's measured check and rewrite", () => {
  test("keep one opening, and each links its reading to it", async () => {
    const { root, rewrite, opening, check } = await runMeasuredCheck();

    const owner = await rewrite();

    expect(owner.stdout).toMatch(/^history rewritten .* collapsed_commits=3 pushes=1 stale_branches=0\n$/);
    expect(owner.exitCode).toBe(0);
    expect(await readEvidence(root)).toMatchObject({ shutdown: "stopped", exit_code: 0, error_code: null });
    const squashed = await readBundle(root, "squash-main-history");
    expect(squashed.opening?.path).toBe(opening.path);
    for (const reading of [check, squashed.task]) expect(reading?.row).toMatchObject({ outcome: "success", host_unit_id: opening.envelope.unit_id });
  }, CASE_TIMEOUT_MS);

  test("still rewrites when the kept opening cannot be vouched for, and keeps no squash reading", async () => {
    const { root, rewrite, opening } = await runMeasuredCheck();
    await writeFile(join(root, HISTORY_CONTROL_BUNDLE, opening.path), "tampered");

    const owner = await rewrite();

    expect(owner.stdout).toStartWith("history rewritten ");
    expect(owner.exitCode).toBe(0);
    expect(owner.stderr).toContain('"code":"GARDENER_MEASURE_FAILED"');
    const named = nameControlTask(nameControlOpening("history", { run_id: CONTROL_ID, attempt: 1, revision: REVISION }), "squash-main-history");
    expect(await Bun.file(join(root, HISTORY_CONTROL_BUNDLE, named.receipt)).exists()).toBe(false);
  }, CASE_TIMEOUT_MS);
});
