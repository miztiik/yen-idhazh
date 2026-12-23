/** Does the runner's environment give the shard job exactly one command, wake and run identity, and refuse everything else as INPUT without repeating it? */
import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { GardenerTaskError } from "../src/capture-gardener-failure";
import { readGardenerRunEnvironment } from "../src/read-gardener-run-environment";
import { makeFolder, plantFiles, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const MAX_EVENT_BYTES = 1024;
const SHA = "a".repeat(40);
const BASE: Readonly<Record<string, string>> = {
  GITHUB_JOB: "run-tasks", GITHUB_EVENT_NAME: "schedule", GITHUB_RUN_ID: "18012345678", GITHUB_RUN_ATTEMPT: "2", GITHUB_SHA: SHA, SHARD: "3",
  RUN_ID: "2026-09-27-18012345678", GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: "summary.md",
};

const read = (changes: Record<string, string | undefined> = {}) => readGardenerRunEnvironment({ ...BASE, ...changes }, MAX_EVENT_BYTES);

async function refusal(changes: Record<string, string | undefined>): Promise<unknown> {
  try {
    await read(changes);
  } catch (error) {
    return error;
  }
  throw new Error("the environment was not refused");
}

describe("a shard job's environment", () => {
  test("gives its command, revision, wake, run and the two things only the owner reads", async () => {
    expect(await read()).toEqual({
      command: { shard: 3, dispatch: { event: "schedule", telemetry_proof: false, force: false } },
      revision: SHA, run_id: "2026-09-27-18012345678", workflow_run_id: "18012345678", attempt: 2, annotate: true, summary_path: "summary.md",
      measure: false, unprepared: true,
    });
  });

  test("is measured only when the machine runtime is ready, and says it was not prepared only on Actions", async () => {
    expect(await read({ IDHAZH_MACHINE_APIS_READY: "true" })).toMatchObject({ measure: true, unprepared: false });
    expect(await read({ IDHAZH_MACHINE_APIS_READY: "false" })).toMatchObject({ measure: false, unprepared: true });
    expect(await read({ GITHUB_ACTIONS: undefined })).toMatchObject({ measure: false, unprepared: false });
  });

  test("takes attempt 1, no workflow commands and no summary page when the runner names none", async () => {
    expect(await read({ GITHUB_RUN_ATTEMPT: undefined, GITHUB_ACTIONS: undefined, GITHUB_STEP_SUMMARY: "" })).toMatchObject({ attempt: 1, annotate: false, summary_path: null });
    expect(await read({ GITHUB_ACTIONS: "false", GITHUB_STEP_SUMMARY: undefined })).toMatchObject({ annotate: false, summary_path: null });
  });

  test("reads a manual dispatch's selection from its event file, and no file for any other event", async () => {
    const folder = await makeFolder();
    await plantFiles(folder, { "event.json": JSON.stringify({ inputs: { telemetry_proof: "true", force: "false" } }) });

    const manual = await read({ GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: join(folder, "event.json") });
    const scheduled = await read({ GITHUB_EVENT_PATH: join(folder, "missing.json") });

    expect(manual.command.dispatch).toEqual({ event: "workflow_dispatch", telemetry_proof: true, force: false });
    expect(scheduled.command.dispatch).toEqual({ event: "schedule", telemetry_proof: false, force: false });
  });

  test.each([
    ["another job", { GITHUB_JOB: "plan" }],
    ["no job", { GITHUB_JOB: undefined }],
    ["no shard", { SHARD: undefined }],
    ["an empty shard", { SHARD: "" }],
    ["a negative shard", { SHARD: "-1" }],
    ["a shard written with a leading zero", { SHARD: "01" }],
    ["a shard that is not whole", { SHARD: "1.5" }],
    ["a shard that is not a number", { SHARD: "all" }],
    ["a shard past what a number can count", { SHARD: "9".repeat(20) }],
    ["no wake id", { RUN_ID: undefined }],
    ["a wake id that is another run's", { RUN_ID: "2026-09-27-18012345679" }],
    ["a wake id whose day is not a day", { RUN_ID: "2026-13-45-18012345678" }],
    ["no workflow run id", { GITHUB_RUN_ID: undefined }],
    ["a workflow run id that is not an id", { GITHUB_RUN_ID: "run/1" }],
    ["no revision", { GITHUB_SHA: undefined }],
    ["a revision that is not a commit", { GITHUB_SHA: "main" }],
    ["an attempt of zero", { GITHUB_RUN_ATTEMPT: "0" }],
    ["an attempt that is not a number", { GITHUB_RUN_ATTEMPT: "second" }],
    ["a manual dispatch with no event file", { GITHUB_EVENT_NAME: "workflow_dispatch" }],
  ])("%s is refused as INPUT, and the error holds no text of the variable", async (_name, changes) => {
    const error = await refusal(changes);

    expect(error).toBeInstanceOf(GardenerTaskError);
    expect(error).toMatchObject({ code: "INPUT", message: "Gardener task failed (INPUT)" });
  });

  test("a manual dispatch whose event file is over the service's bound is refused as INPUT, and one that holds a forced telemetry proof is left for the route's plan to refuse", async () => {
    const folder = await makeFolder();
    await plantFiles(folder, {
      "big.json": JSON.stringify({ inputs: { telemetry_proof: "false", force: "false", note: "x".repeat(MAX_EVENT_BYTES) } }),
      "forced.json": JSON.stringify({ inputs: { telemetry_proof: "true", force: "true" } }),
    });

    expect(await refusal({ GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: join(folder, "big.json") })).toMatchObject({ code: "INPUT" });
    expect((await read({ GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: join(folder, "forced.json") })).command.dispatch)
      .toEqual({ event: "workflow_dispatch", telemetry_proof: true, force: true });
  });
});
