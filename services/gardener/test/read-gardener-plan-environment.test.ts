/** Does the plan job read its dispatch, revision and run identity once from the runner, and refuse anything else without quoting it? */
import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { GardenerTaskError } from "../src/capture-gardener-failure";
import { readGardenerPlanEnvironment } from "../src/read-gardener-plan-environment";
import { writeCommittedFile } from "./build-gardener-config";
import { makeCheckoutRoot, removeCheckoutRoots, REVISION } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

const MAX_EVENT_BYTES = 256;
const SCHEDULED = { GITHUB_EVENT_NAME: "schedule", GITHUB_SHA: REVISION };

async function writeEvent(contents: string | Uint8Array): Promise<string> {
  const root = await makeCheckoutRoot();
  await writeCommittedFile(root, "event.json", contents);
  return join(root, "event.json");
}

async function refusalOf(env: Record<string, string | undefined>): Promise<GardenerTaskError> {
  const refused = await readGardenerPlanEnvironment(env, MAX_EVENT_BYTES).then(() => null, (error: unknown) => error);
  expect(refused).toBeInstanceOf(GardenerTaskError);
  return refused as GardenerTaskError;
}

describe("a scheduled wake", () => {
  test("carries no selection, and its event file is never read", async () => {
    const environment = await readGardenerPlanEnvironment(
      { ...SCHEDULED, GITHUB_RUN_ID: "17", GITHUB_RUN_ATTEMPT: "2", GITHUB_EVENT_PATH: "/nowhere/event.json" }, MAX_EVENT_BYTES,
    );

    expect(environment).toEqual({
      command: { dispatch: { event: "schedule", telemetry_proof: false, force: false } },
      revision: REVISION, run_id: "17", attempt: 2, control: null, unprepared: false,
    });
  });

  test("with no event name and no run identity is read as a local run: no event, run `local`, attempt 1", async () => {
    expect(await readGardenerPlanEnvironment({ GITHUB_SHA: REVISION }, MAX_EVENT_BYTES)).toEqual({
      command: { dispatch: { event: "", telemetry_proof: false, force: false } },
      revision: REVISION, run_id: "local", attempt: 1, control: null, unprepared: false,
    });
  });
});

describe("the measurement of the plan", () => {
  const READY = { ...SCHEDULED, GITHUB_RUN_ID: "17", IDHAZH_MACHINE_APIS_READY: "true", GITHUB_ACTIONS: "true" };

  test("is under the control run id when the machine runtime is ready and the workflow names its run", async () => {
    const environment = await readGardenerPlanEnvironment({ ...READY, RUN_ID: "2026-12-22-17" }, MAX_EVENT_BYTES);

    expect(environment.control).toEqual({ run_id: "2026-12-22-17" });
    expect(environment.unprepared).toBe(false);
  });

  test.each([
    ["no run id", undefined],
    ["an empty run id", ""],
  ])("is none when the runtime is ready and the workflow names %s", async (_name, RUN_ID) => {
    const environment = await readGardenerPlanEnvironment({ ...READY, ...(RUN_ID === undefined ? {} : { RUN_ID }) }, MAX_EVENT_BYTES);

    expect(environment.control).toBeNull();
    expect(environment.unprepared).toBe(false);
  });

  test("is none when the runtime is not ready, said on an Actions runner only, and a run id is then not read at all", async () => {
    const env = { ...READY, IDHAZH_MACHINE_APIS_READY: undefined, RUN_ID: "not a run id" };

    expect(await readGardenerPlanEnvironment(env, MAX_EVENT_BYTES)).toMatchObject({ control: null, unprepared: true });
    expect(await readGardenerPlanEnvironment({ ...env, IDHAZH_MACHINE_APIS_READY: "false" }, MAX_EVENT_BYTES)).toMatchObject({ control: null, unprepared: true });
    expect(await readGardenerPlanEnvironment({ ...env, GITHUB_ACTIONS: undefined }, MAX_EVENT_BYTES)).toMatchObject({ control: null, unprepared: false });
  });

  test.each([
    ["words that are no run id", "not a run id"],
    ["a day that does not exist", "2026-02-30-17"],
    ["no run number", "2026-12-22"],
    ["another run's number", "2026-12-22-18"],
    ["a longer number ending in this run's", "2026-12-22-117"],
  ])("with %s is refused as INPUT, quoting none of it", async (_name, RUN_ID) => {
    const refusal = await refusalOf({ ...READY, RUN_ID });

    expect(refusal.code).toBe("INPUT");
    expect(refusal.message).toBe("Gardener task failed (INPUT)");
  });
});

describe("a manual dispatch", () => {
  test("is read from the event file, whether the runner wrote its flags as words or as booleans", async () => {
    const words = await readGardenerPlanEnvironment({
      GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_SHA: REVISION,
      GITHUB_EVENT_PATH: await writeEvent(JSON.stringify({ inputs: { telemetry_proof: "true", force: "false" } })),
    }, MAX_EVENT_BYTES);
    const booleans = await readGardenerPlanEnvironment({
      GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_SHA: REVISION,
      GITHUB_EVENT_PATH: await writeEvent(JSON.stringify({ inputs: { telemetry_proof: true, force: false } })),
    }, MAX_EVENT_BYTES);

    expect(words.command.dispatch).toEqual({ event: "workflow_dispatch", telemetry_proof: true, force: false });
    expect(booleans.command).toEqual(words.command);
  });

  test("with a file exactly at the bound is read, and one byte over it is refused unread", async () => {
    const event = JSON.stringify({ inputs: { telemetry_proof: "false", force: "false" } });
    const at = event + " ".repeat(MAX_EVENT_BYTES - event.length);
    const env = { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_SHA: REVISION };

    expect((await readGardenerPlanEnvironment({ ...env, GITHUB_EVENT_PATH: await writeEvent(at) }, MAX_EVENT_BYTES)).command.dispatch.force).toBe(false);
    expect((await refusalOf({ ...env, GITHUB_EVENT_PATH: await writeEvent(`${at} `) })).code).toBe("INPUT");
  });

  test.each([
    ["no event file named", undefined],
    ["an event file that is not there", "absent"],
  ])("with %s is refused as INPUT", async (_name, path) => {
    const root = await makeCheckoutRoot();
    const refusal = await refusalOf({
      GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_SHA: REVISION, ...(path === undefined ? {} : { GITHUB_EVENT_PATH: join(root, path) }),
    });

    expect(refusal.code).toBe("INPUT");
  });

  test.each([
    ["text that is not JSON", "not JSON"],
    ["bytes that are not UTF-8", Uint8Array.of(0xff, 0xfe)],
    ["a proof flag that is not a boolean", JSON.stringify({ inputs: { telemetry_proof: "yes" } })],
    ["inputs that are not an object", JSON.stringify({ inputs: [] })],
  ])("an event file of %s is refused as INPUT", async (_name, contents) => {
    const refusal = await refusalOf({
      GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_SHA: REVISION, GITHUB_EVENT_PATH: await writeEvent(contents),
    });

    expect(refusal.code).toBe("INPUT");
  });
});

describe("the identity of the run", () => {
  test.each([
    ["no revision", { GITHUB_SHA: undefined }],
    ["a short revision", { GITHUB_SHA: REVISION.slice(1) }],
    ["a run identity with a space", { GITHUB_RUN_ID: "a b" }],
    ["an attempt of zero", { GITHUB_RUN_ATTEMPT: "0" }],
    ["an attempt that is not a number", { GITHUB_RUN_ATTEMPT: "two" }],
    ["an event name outside the runner's grammar", { GITHUB_EVENT_NAME: "Workflow Dispatch" }],
  ])("%s is refused as INPUT, and the refusal quotes none of it", async (_name, change) => {
    const refusal = await refusalOf({ ...SCHEDULED, ...change });

    expect(refusal.code).toBe("INPUT");
    expect(refusal.message).toBe("Gardener task failed (INPUT)");
  });
});
