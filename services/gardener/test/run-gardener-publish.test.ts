/** Does the owner CLI print the append's reply through a real child, measure the append when it can without changing what lands, and refuse with one line and an exit status? Real git, a real origin, a real machine listener. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serverEvidenceFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { PUBLISH_DIRECTORY, PublishGardenerFingerprintsResultSchema } from "../src/declare-publish-gardener-fingerprints";
import { nameControlArtifact } from "../src/name-control-evidence";
import { CONTROL_BUNDLE_FOLDER, MACHINE_STATE_FOLDER } from "../src/run-measured-control-task";
import { CONTROL_RUN_ID } from "./build-append-evidence";
import { GITHUB_RUN_ID, PublishWorld, readOwnBundle } from "./build-publish-world";
import type { CheckoutOptions, PublishCheckout } from "./build-publish-world";
import { removeCheckoutRoots } from "./build-gardener-service";
import { LANDING_TIMEOUT_MS } from "./build-landing-fixture";
import { removeCheckouts } from "./make-checkout";

let world: PublishWorld;
beforeAll(async () => {
  world = await PublishWorld.create();
}, 240_000);
afterAll(async () => {
  world.close();
  await removeCheckouts();
  await removeCheckoutRoots();
});

const CLI = fileURLToPath(new URL("../src/run-gardener-publish.ts", import.meta.url));
const UNPREPARED_WARNING = "::warning title=Task Performance::Machine API runtime was not prepared";
// Text no line the owner prints may repeat: what a committed file said is never part of a refusal.
const MARKER = "marker-text-from-the-file";
// Nothing the runner set for this test run may steer the owner, so only what a case names is in its environment.
const STEERING = /^(?:GITHUB_|IDHAZH_MACHINE_|RUN_ID$|PLAN_ATTEMPT$|HISTORY_ATTEMPT$|BUN_OPTIONS$)/;
// What the workflow gives the job that appends, for the evidence the test world holds.
const WORKFLOW = {
  GITHUB_JOB: "publish-fingerprints", GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT: "1", RUN_ID: CONTROL_RUN_ID, PLAN_ATTEMPT: "1", HISTORY_ATTEMPT: "1",
} as const;
const MEASURED = { GITHUB_ACTIONS: "true", IDHAZH_MACHINE_APIS_READY: "true" } as const;

const exists = (path: string) => stat(path).then(() => true, () => false);
const directoryOf = (checkout: PublishCheckout) => join(checkout.root, ...PUBLISH_DIRECTORY.split("/"));
const named = () => world.pathsOf(world.evidence.plan1, world.evidence.history1);
const sorted = (paths: readonly string[]) => [...paths].sort();
const onMain = (checkout: PublishCheckout) => sorted(world.git(checkout.shard.origin, "diff", "--name-only", checkout.revision, "main").trim().split("\n").filter(line => line !== ""));

// The environment is read when the owner starts, so the git settings the world holds the test process to are the owner's too.
async function runOwner(checkout: PublishCheckout, env: Record<string, string | undefined>) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !STEERING.test(name)));
  const child = Bun.spawn([process.execPath, CLI], {
    cwd: checkout.root, stdout: "pipe", stderr: "pipe",
    env: { ...inherited, GITHUB_SHA: checkout.revision, ...WORKFLOW, ...Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined)) } as Record<string, string>,
  });
  try {
    const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, stderr, exitCode, lines: stderr.split("\n") };
  } finally {
    child.kill();
  }
}

async function prepared(options: CheckoutOptions = {}): Promise<PublishCheckout> {
  const checkout = await world.checkout({ service: true, ...options });
  await world.placeIncoming(checkout, [{ evidence: world.evidence.plan1 }, { evidence: world.evidence.history1 }]);
  return checkout;
}

describe("the measured append", () => {
  test("lands the named evidence and its own, prints the reply and exits 0, over a listener with a one second idle bound", async () => {
    // The committed idle bound is 30 seconds. Here it is one, and a measured append waits far longer than that for its answer, so
    // where the listener enforces the bound on a pending command, a route that did not hold its connection open would be cut.
    // Bun was not seen to cut a command POST on Windows, so there this shows only that the owner works over a short bound; the
    // release itself is pinned by `create-gardener-app.test.ts` and by the route's own test.
    const checkout = await prepared({ machine: true, idleTimeoutSeconds: 1 });

    const owner = await runOwner(checkout, MEASURED);

    expect(owner.exitCode).toBe(0);
    expect(owner.lines).not.toContain(UNPREPARED_WARNING);
    const reply = PublishGardenerFingerprintsResultSchema.parse(JSON.parse(owner.stdout));
    const { kept, reading } = await readOwnBundle(checkout);
    if (kept === undefined || reading === undefined) throw new Error("A measured append keeps its opening and its reading");
    expect(reply).toMatchObject({ landing: "landed", push_count: 1, refusal_paths: [] });
    expect(reply.evidence_files).toEqual([...named(), kept.path, reading.path]);
    expect(onMain(checkout)).toEqual(sorted(reply.evidence_files));
    expect(reading.row).toMatchObject({ task_name: "prepare-control-append", outcome: "success", host_unit_id: kept.envelope.unit_id });
    expect(kept.row).toMatchObject({ job: "publish-fingerprints", task_name: "publish-fingerprints" });
    // The owner's record says the child was ready and stopped clean.
    expect(JSON.parse(await readFile(join(directoryOf(checkout), serverEvidenceFilename("gardener")), "utf8"))).toMatchObject({ startup: "ready", shutdown: "stopped", exit_code: 0 });
  }, 360_000);
});

describe("an append that is not measured", () => {
  test("on a runner that did not prepare the machine runtime lands the named evidence alone, says so on stderr only, and keeps no bundle", async () => {
    const checkout = await prepared();

    const owner = await runOwner(checkout, { GITHUB_ACTIONS: "true", PLAN_ATTEMPT: "" });

    expect(owner.exitCode).toBe(0);
    expect(owner.stdout).not.toContain("::warning");
    expect(owner.lines).toContain(UNPREPARED_WARNING);
    expect(owner.lines).toContain("::warning title=Task Performance::Gardener plan supplied no control evidence");
    expect(owner.lines).not.toContain("::warning title=Task Performance::Gardener history supplied no control evidence");
    const reply = PublishGardenerFingerprintsResultSchema.parse(JSON.parse(owner.stdout));
    expect(reply.landing).toBe("landed");
    // The plan named no attempt, so only the history's files are asked for, though the download holds both.
    expect(reply.evidence_files).toEqual(world.pathsOf(world.evidence.history1));
    expect(onMain(checkout)).toEqual(sorted(reply.evidence_files));
    expect(await exists(join(directoryOf(checkout), CONTROL_BUNDLE_FOLDER))).toBe(false);
    expect(await exists(join(directoryOf(checkout), MACHINE_STATE_FOLDER))).toBe(false);
  }, LANDING_TIMEOUT_MS);
});

describe("a refused append", () => {
  test("evidence that fails a check prints no reply, ends with CHECK_REFUSED, the job and the check, exits 2, and lands nothing", async () => {
    const checkout = await prepared();
    const path = join(checkout.incoming, nameControlArtifact("plan", CONTROL_RUN_ID, 1), named()[0] ?? "");
    await writeFile(path, Buffer.concat([await readFile(path), Buffer.from(MARKER)]));
    const before = world.landing.tip(checkout.shard);

    const owner = await runOwner(checkout, {});

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("CHECK_REFUSED plan bytes-changed");
    expect(owner.stderr).not.toContain(MARKER);
    expect(owner.exitCode).toBe(2);
    expect(world.landing.tip(checkout.shard)).toBe(before);
  }, LANDING_TIMEOUT_MS);

  test("a child that has not answered within the append's wait is closed, and the run ends with APPEND_TIMED_OUT and exit 2", async () => {
    const checkout = await prepared();
    // The wait is the landing's deadline plus the machine listener's waits, all made too short for any append to meet.
    const retry = join(checkout.root, "config", "push-retry.json");
    await writeFile(retry, JSON.stringify({ ...JSON.parse(await readFile(retry, "utf8")), deadline_seconds: { default: 0.001 } }));
    const listeners = join(checkout.root, "config", "hono-server.json");
    const settings = JSON.parse(await readFile(listeners, "utf8"));
    settings.listeners.machine.supervision = { readiness_timeout_ms: 1, shutdown_timeout_ms: 1, forced_exit_timeout_ms: 1 };
    await writeFile(listeners, JSON.stringify(settings));

    const owner = await runOwner(checkout, {});

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("APPEND_TIMED_OUT");
    expect(owner.exitCode).toBe(2);
    expect(JSON.parse(await readFile(join(directoryOf(checkout), serverEvidenceFilename("gardener")), "utf8"))).toMatchObject({ error_code: "APPEND_TIMED_OUT" });
  }, LANDING_TIMEOUT_MS);

  test("a landing that could not be prepared prints the reply in the delivery's word and exits 1", async () => {
    const checkout = await prepared();
    world.git(checkout.root, "remote", "remove", "origin");

    const owner = await runOwner(checkout, {});

    expect(owner.exitCode).toBe(1);
    expect(PublishGardenerFingerprintsResultSchema.parse(JSON.parse(owner.stdout))).toMatchObject({ landing: "preparation-failure", candidate: null, push_count: 0 });
  }, LANDING_TIMEOUT_MS);

  test.each([
    ["a policy that is missing", "config/push-retry.json", undefined, "CONFIG_REFUSED config/push-retry.json missing"],
    ["a policy that is not JSON", "config/push-retry.json", MARKER, "CONFIG_REFUSED config/push-retry.json not-json"],
    ["an identity that is missing", "config/data-delivery.json", undefined, "CONFIG_REFUSED config/data-delivery.json missing"],
    ["an identity that breaks its contract", "config/data-delivery.json", JSON.stringify({ name: MARKER }), "CONFIG_REFUSED config/data-delivery.json invalid_type@email"],
  ])("with %s ends with the file and the closed rule, exits 2, and starts no child", async (_name, file, text, line) => {
    const checkout = await prepared();
    const path = join(checkout.root, ...file.split("/"));
    if (text === undefined) await rm(path);
    else await writeFile(path, text);

    const owner = await runOwner(checkout, {});

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(entry => entry !== "").at(-1)).toBe(line);
    expect(owner.stderr).not.toContain(MARKER);
    expect(owner.exitCode).toBe(2);
    expect(await exists(join(directoryOf(checkout), serverEvidenceFilename("gardener")))).toBe(false);
  }, LANDING_TIMEOUT_MS);

  test.each([
    ["another job's name", { GITHUB_JOB: "history" }],
    ["a control run id that is another run's", { RUN_ID: "2026-11-30-18" }],
    ["an attempt past the run's own", { PLAN_ATTEMPT: "3" }],
    ["no revision", { GITHUB_SHA: "" }],
  ])("under %s is refused as INPUT before any child is started", async (_name, env) => {
    const checkout = await prepared();

    const owner = await runOwner(checkout, env);

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("INPUT");
    expect(owner.exitCode).toBe(2);
    expect(await exists(join(directoryOf(checkout), serverEvidenceFilename("gardener")))).toBe(false);
  }, LANDING_TIMEOUT_MS);
});
