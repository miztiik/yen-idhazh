/** Does the owner read the append job's whole environment once, mint the control run id as the workflow does, and refuse as INPUT every variable that is not exactly what the workflow sets, naming none of them? */
import { describe, expect, test } from "bun:test";
import { GardenerTaskError } from "../src/capture-gardener-failure";
import { readGardenerPublishEnvironment } from "../src/read-gardener-publish-environment";
import { REVISION } from "./build-gardener-service";

// What the workflow gives the job that appends: its own name, the commit, the run and its attempt, and the evidence of the jobs before it.
const WORKFLOW = {
  GITHUB_JOB: "publish-fingerprints", GITHUB_SHA: REVISION, GITHUB_RUN_ID: "17", GITHUB_RUN_ATTEMPT: "2", RUN_ID: "2026-11-30-17",
  PLAN_ATTEMPT: "1", HISTORY_ATTEMPT: "2", IDHAZH_MACHINE_APIS_READY: "true", GITHUB_ACTIONS: "true",
} as const;
const TODAY = "2026-12-22";
const read = (changes: Record<string, string | undefined> = {}) => readGardenerPublishEnvironment({ ...WORKFLOW, ...changes }, TODAY);
const refusal = (changes: Record<string, string | undefined>): unknown => {
  try { read(changes); } catch (error) { return error; }
  return undefined;
};

describe("the environment of the job that appends", () => {
  test("is read whole: the command, the revision, the run, the control run id, whether it measures, and the runners that gave no evidence", () => {
    expect(read()).toEqual({
      command: { plan_attempt: 1, history_attempt: 2 }, revision: REVISION, run_id: "17", attempt: 2, control_run_id: "2026-11-30-17", measure: true,
      unsupplied: [], unprepared: false, actions: true,
    });
  });

  test("names a runner that uploaded nothing by an empty attempt, and says so", () => {
    expect(read({ PLAN_ATTEMPT: "", HISTORY_ATTEMPT: undefined })).toMatchObject({ command: { plan_attempt: null, history_attempt: null }, unsupplied: ["plan", "history"] });
    expect(read({ HISTORY_ATTEMPT: "" })).toMatchObject({ command: { plan_attempt: 1, history_attempt: null }, unsupplied: ["history"] });
  });

  test("mints the control run id the workflow mints when no earlier job gave one: the day the job started, and this run's id", () => {
    expect(read({ RUN_ID: "" }).control_run_id).toBe(`${TODAY}-17`);
    expect(read({ RUN_ID: undefined }).control_run_id).toBe(`${TODAY}-17`);
  });

  test("keeps the day a control run id names, never the day of the clock: a run that crossed midnight keeps one day", () => {
    expect(read({ RUN_ID: "2026-11-30-17" }).control_run_id).toBe("2026-11-30-17");
  });

  test("measures only when the runner prepared the machine runtime, and says on an Actions runner that it was not", () => {
    expect(read({ IDHAZH_MACHINE_APIS_READY: "true" })).toMatchObject({ measure: true, unprepared: false });
    expect(read({ IDHAZH_MACHINE_APIS_READY: "" })).toMatchObject({ measure: false, unprepared: true });
    expect(read({ IDHAZH_MACHINE_APIS_READY: undefined, GITHUB_ACTIONS: undefined })).toMatchObject({ measure: false, unprepared: false, actions: false });
    expect(read({ IDHAZH_MACHINE_APIS_READY: "yes" }).measure).toBe(false);
  });

  test("takes attempt 1 when the runner names none, which is a run that was never retried", () => {
    expect(read({ GITHUB_RUN_ATTEMPT: undefined, PLAN_ATTEMPT: "1", HISTORY_ATTEMPT: "" })).toMatchObject({ attempt: 1 });
  });
});

describe("an environment that is not the workflow's", () => {
  const MARKER = "marker-text-from-a-variable";
  test.each([
    ["another job's name", { GITHUB_JOB: "history" }],
    ["no job name", { GITHUB_JOB: undefined }],
    ["no revision", { GITHUB_SHA: "" }],
    ["a revision that is not a commit", { GITHUB_SHA: "main" }],
    ["no run id", { GITHUB_RUN_ID: undefined }],
    ["a run id that is not a number", { GITHUB_RUN_ID: "local", RUN_ID: "" }],
    ["an attempt that is not a number", { GITHUB_RUN_ATTEMPT: "two" }],
    ["attempt 0", { GITHUB_RUN_ATTEMPT: "0" }],
    ["a control run id that is another run's", { RUN_ID: "2026-11-30-18" }],
    ["a control run id with no real day", { RUN_ID: "2026-02-30-17" }],
    ["a control run id that is a path", { RUN_ID: "../2026-11-30-17" }],
    ["a plan attempt of 0", { PLAN_ATTEMPT: "0" }],
    ["a plan attempt that is not a number", { PLAN_ATTEMPT: MARKER }],
    ["a history attempt past the run's own", { HISTORY_ATTEMPT: "3" }],
    ["a negative history attempt", { HISTORY_ATTEMPT: "-1" }],
  ])("%s is refused as INPUT, and the reason names no variable's text", (_name, changes) => {
    const error = refusal(changes);

    expect(error).toBeInstanceOf(GardenerTaskError);
    expect((error as GardenerTaskError).code).toBe("INPUT");
    expect((error as GardenerTaskError).message).not.toContain(MARKER);
  });
});
