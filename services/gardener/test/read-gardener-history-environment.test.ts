/** Does the rewrite's gate let only the history job of the committed workflow on main through, with a TODAY within a day of its own clock, and refuse every other environment as INPUT, naming no variable's text? */
import { describe, expect, test } from "bun:test";
import { GardenerTaskError } from "../src/capture-gardener-failure";
import { readGardenerHistoryRewriteEnvironment } from "../src/read-gardener-history-environment";
import { REVISION } from "./build-gardener-service";

const HISTORY_WORKFLOW_REF = "owner/repo/.github/workflows/idhazh-gardener.yml@refs/heads/main";
// What the workflow gives the step that rewrites: its job, event, ref and workflow, the run, and the day the due check printed.
const WORKFLOW = {
  GITHUB_ACTIONS: "true", GITHUB_JOB: "history", GITHUB_EVENT_NAME: "schedule", GITHUB_REF: "refs/heads/main",
  GITHUB_REPOSITORY: "owner/repo", GITHUB_WORKFLOW_REF: HISTORY_WORKFLOW_REF,
  GITHUB_SHA: REVISION, GITHUB_RUN_ID: "17", GITHUB_RUN_ATTEMPT: "2", TODAY: "2026-12-22",
} as const;
const CLOCK_DAY = "2026-12-22";
const read = (changes: Record<string, string | undefined> = {}, clockDay: string = CLOCK_DAY) =>
  readGardenerHistoryRewriteEnvironment({ ...WORKFLOW, ...changes }, clockDay);

function expectRefused(changes: Record<string, string | undefined>, clockDay: string = CLOCK_DAY): void {
  let refusal: unknown;
  try {
    read(changes, clockDay);
  } catch (error) {
    refusal = error;
  }
  expect(refusal).toBeInstanceOf(GardenerTaskError);
  expect((refusal as GardenerTaskError).code).toBe("INPUT");
  expect((refusal as GardenerTaskError).message).not.toContain("marker-text");
}

describe("the environment of the step that rewrites", () => {
  test("is read whole for a scheduled wake and for a manual dispatch", () => {
    const whole = { revision: REVISION, run_id: "17", attempt: 2, today: "2026-12-22", wake_run_id: "2026-12-22-17", control: null, unprepared: true };
    expect(read()).toEqual(whole);
    expect(read({ GITHUB_EVENT_NAME: "workflow_dispatch" })).toEqual(whole);
  });

  test("files the row under the wake's run id the plan job named, and refuses another run's", () => {
    expect(read({ RUN_ID: "2026-12-21-17" })).toMatchObject({ wake_run_id: "2026-12-21-17", control: null });
    expectRefused({ RUN_ID: "2026-12-22-18" });
  });

  test("measures under the control run id when the runner prepared the machine runtime", () => {
    expect(read({ IDHAZH_MACHINE_APIS_READY: "true", RUN_ID: "2026-12-22-17" })).toMatchObject({ control: { run_id: "2026-12-22-17" }, unprepared: false });
  });

  test.each([
    ["not on Actions", { GITHUB_ACTIONS: undefined }],
    ["on a runner that does not call itself Actions", { GITHUB_ACTIONS: "false" }],
    ["in another job", { GITHUB_JOB: "run" }],
    ["in no job", { GITHUB_JOB: undefined }],
    ["woken by a push", { GITHUB_EVENT_NAME: "push" }],
    ["woken by a pull request", { GITHUB_EVENT_NAME: "pull_request_target" }],
    ["on another branch", { GITHUB_REF: "refs/heads/marker-text" }],
    ["on a tag named main", { GITHUB_REF: "refs/tags/main" }],
    ["run by another workflow", { GITHUB_WORKFLOW_REF: "owner/repo/.github/workflows/digest.yml@refs/heads/main" }],
    ["run by the workflow of another branch", { GITHUB_WORKFLOW_REF: "owner/repo/.github/workflows/idhazh-gardener.yml@refs/heads/marker-text" }],
    ["run by another repository's workflow", { GITHUB_WORKFLOW_REF: HISTORY_WORKFLOW_REF.replace("owner/", "marker-text/") }],
    ["naming no workflow", { GITHUB_WORKFLOW_REF: undefined }],
    ["naming no repository", { GITHUB_REPOSITORY: undefined }],
    ["naming a repository that climbs", { GITHUB_REPOSITORY: "owner/..", GITHUB_WORKFLOW_REF: "owner/../.github/workflows/idhazh-gardener.yml@refs/heads/main" }],
    ["with a revision that is not a commit", { GITHUB_SHA: "main" }],
  ])("%s is refused", (_name, changes) => expectRefused(changes));
});

describe("TODAY, which sets the cut", () => {
  test.each(["2026-12-21", "2026-12-22", "2026-12-23"])("%s, within a day of the clock, is the day the rewrite cuts from", today => {
    expect(read({ TODAY: today }).today).toBe(today);
  });

  test.each([
    ["two days before", "2026-12-20"],
    ["two days after", "2026-12-24"],
    ["empty", ""],
    ["missing", undefined],
    ["a date in another order", "22-12-2026"],
    ["an instant", "2026-12-22T00:00:00Z"],
  ])("%s is refused", (_name, today) => expectRefused({ TODAY: today }));

  test("is refused for a day no calendar holds, even one a date parser would roll into range", () => {
    expectRefused({ TODAY: "2026-02-29" }, "2026-03-01");
  });
});
