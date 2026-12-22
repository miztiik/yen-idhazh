/** Does a measured append keep its own opening and reading and land what it kept beside the named evidence, and does it land the named evidence all the same, however measuring goes? Real machine listener, real git. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GardenerRefusalSchema } from "../src/declare-gardener-protocol";
import { PUBLISH_DIRECTORY, PublishGardenerFingerprintsResultSchema, STAGE_FOLDER } from "../src/declare-publish-gardener-fingerprints";
import { nameControlArtifact } from "../src/name-control-evidence";
import { CONTROL_BUNDLE_FOLDER, MACHINE_STATE_FOLDER } from "../src/run-measured-control-task";
import { CONTROL_RUN_ID } from "./build-append-evidence";
import { answerAppend, PublishWorld, readOwnBundle } from "./build-publish-world";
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

const BODY = { plan_attempt: 1, history_attempt: 1 };
const exists = (path: string) => stat(path).then(() => true, () => false);
const directoryOf = (checkout: PublishCheckout) => join(checkout.root, ...PUBLISH_DIRECTORY.split("/"));
const named = () => world.pathsOf(world.evidence.plan1, world.evidence.history1);
const sorted = (paths: readonly string[]) => [...paths].sort();
const onMain = (checkout: PublishCheckout) => sorted(world.git(checkout.shard.origin, "diff", "--name-only", checkout.revision, "main").trim().split("\n").filter(line => line !== ""));

// A checkout the append can be measured in: its own service settings, the machine listener's files and the named evidence.
async function measured(options: CheckoutOptions = {}): Promise<PublishCheckout> {
  const checkout = await world.checkout({ service: true, machine: true, ...options });
  await world.placeIncoming(checkout, [{ evidence: world.evidence.plan1 }, { evidence: world.evidence.history1 }]);
  return checkout;
}

/** One measured answer, with what the process wrote through `console.error` collected: the machine's own lines are not diagnostics of this service. */
async function answerMeasured(checkout: PublishCheckout, body: unknown = BODY) {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...parts: unknown[]) => { lines.push(parts.map(String).join(" ")); };
  try {
    const reply = await answerAppend(checkout, body, { startup: { measure: true } });
    const codes = lines.flatMap(line => {
      try { const { code } = JSON.parse(line) as { code?: unknown }; return typeof code === "string" ? [code] : []; } catch { return []; }
    });
    return { reply, codes };
  } finally {
    console.error = original;
  }
}

describe("an append measured under the machine listener", () => {
  test("lands its own opening and its completed reading, linked, beside the named evidence in one commit", async () => {
    const checkout = await measured();

    const { reply, codes } = await answerMeasured(checkout);

    const result = PublishGardenerFingerprintsResultSchema.parse(reply);
    const { kept, reading } = await readOwnBundle(checkout);
    if (kept === undefined || reading === undefined) throw new Error("A measured append keeps its opening and its reading");
    expect(codes).toEqual([]);
    expect(result.landing).toBe("landed");
    expect(result.evidence_files).toEqual([...named(), kept.path, reading.path]);
    expect(onMain(checkout)).toEqual(sorted(result.evidence_files));
    // The opening is filed under the job and the reading under the operation it timed, and the reading is of a completed one and links to the opening.
    expect(kept.row).toMatchObject({ job: "publish-fingerprints", pipeline_name: "gardener", task_name: "publish-fingerprints", shard: 0, date: "2026-11-30" });
    expect(reading.row).toMatchObject({ task_name: "prepare-control-append", task_kind: "workflow-task", outcome: "success", host_unit_id: kept.envelope.unit_id });
    for (const file of [kept, reading]) {
      expect(world.git(checkout.root, "hash-object", "--no-filters", join(directoryOf(checkout), CONTROL_BUNDLE_FOLDER, ...file.path.split("/"))).trim())
        .toBe(world.git(checkout.shard.origin, "rev-parse", `main:${file.path}`).trim());
    }
    expect(await exists(join(directoryOf(checkout), STAGE_FOLDER))).toBe(false);
  }, LANDING_TIMEOUT_MS);

  test("lands the reading alone, unlinked, when the opening fingerprint is switched off", async () => {
    const checkout = await measured({ machine: { fingerprint: false } });

    const { reply, codes } = await answerMeasured(checkout);

    const result = PublishGardenerFingerprintsResultSchema.parse(reply);
    const { kept, reading } = await readOwnBundle(checkout);
    if (reading === undefined) throw new Error("A measured append keeps its reading");
    expect(codes).toEqual([]);
    expect(kept).toBeUndefined();
    expect(reading.row).toMatchObject({ outcome: "success", host_unit_id: null });
    expect(result.evidence_files).toEqual([...named(), reading.path]);
    expect(onMain(checkout)).toEqual(sorted(result.evidence_files));
  }, LANDING_TIMEOUT_MS);

  test("whose job is refused records its own reading as an error, keeps it in its bundle, and lands nothing", async () => {
    const checkout = await measured();
    const path = join(checkout.incoming, nameControlArtifact("history", CONTROL_RUN_ID, 1), world.pathsOf(world.evidence.history1)[0] ?? "");
    await writeFile(path, Buffer.concat([await readFile(path), Buffer.from("x")]));
    const before = world.landing.tip(checkout.shard);

    const { reply } = await answerMeasured(checkout);

    expect(GardenerRefusalSchema.parse(reply)).toMatchObject({ code: "CHECK_REFUSED", check: { id: "bytes-changed", job: "history" } });
    const { reading } = await readOwnBundle(checkout);
    expect(reading?.row).toMatchObject({ outcome: "error" });
    expect(world.landing.tip(checkout.shard)).toBe(before);
  }, LANDING_TIMEOUT_MS);
});

describe("an append whose measuring fails still lands the named evidence, once", () => {
  test("when the machine listener cannot start: nothing of its own is kept, so nothing of its own lands", async () => {
    const checkout = await measured();
    await rm(join(checkout.root, "config", "host-probes.json"));

    const { reply, codes } = await answerMeasured(checkout);

    const result = PublishGardenerFingerprintsResultSchema.parse(reply);
    expect(codes).toEqual(["GARDENER_CONTROL_MEASURE_FAILED"]);
    expect(result.landing).toBe("landed");
    expect(result.evidence_files).toEqual(named());
    expect(onMain(checkout)).toEqual(sorted(named()));
    expect(await exists(join(directoryOf(checkout), CONTROL_BUNDLE_FOLDER))).toBe(false);
  }, LANDING_TIMEOUT_MS);

  test("when the reading cannot be recorded after the opening was taken: the opening is kept and lands alone, beside the named evidence", async () => {
    const checkout = await measured();
    // A file where the task reading's folder must go: the opening is written, and the reading cannot be.
    await mkdir(join(directoryOf(checkout), MACHINE_STATE_FOLDER, "raw"), { recursive: true });
    await writeFile(join(directoryOf(checkout), MACHINE_STATE_FOLDER, "raw", "task-performance"), "not a folder");

    const { reply, codes } = await answerMeasured(checkout);

    const result = PublishGardenerFingerprintsResultSchema.parse(reply);
    const { kept, reading } = await readOwnBundle(checkout);
    if (kept === undefined) throw new Error("The opening was filed before the reading could not be, so the bundle keeps it");
    expect(codes).toEqual(["GARDENER_CONTROL_MEASURE_FAILED"]);
    expect(reading).toBeUndefined();
    expect(result.landing).toBe("landed");
    expect(result.evidence_files).toEqual([...named(), kept.path]);
    expect(onMain(checkout)).toEqual(sorted(result.evidence_files));
  }, LANDING_TIMEOUT_MS);

  test("when the bundle cannot keep the reading after it kept the opening: the opening lands alone, as the Python appender lands it", async () => {
    const checkout = await measured();
    // A file where the reading's folder in the bundle must go: the opening is kept first, and the reading cannot be.
    const raw = join(directoryOf(checkout), CONTROL_BUNDLE_FOLDER, "state", "raw");
    await mkdir(raw, { recursive: true });
    await writeFile(join(raw, "task-performance"), "not a folder");

    const { reply, codes } = await answerMeasured(checkout);

    const result = PublishGardenerFingerprintsResultSchema.parse(reply);
    const { kept, reading } = await readOwnBundle(checkout);
    if (kept === undefined) throw new Error("The opening was kept before the reading could not be");
    expect(codes).toEqual(["GARDENER_CONTROL_RETAIN_FAILED"]);
    expect(reading).toBeUndefined();
    expect(result.landing).toBe("landed");
    expect(result.evidence_files).toEqual([...named(), kept.path]);
    expect(onMain(checkout)).toEqual(sorted(result.evidence_files));
  }, LANDING_TIMEOUT_MS);
});
