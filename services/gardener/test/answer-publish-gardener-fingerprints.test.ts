/** Does the publish route answer one command with the landing the evidence earned, or with the refusal its code names, and leave main, the checkout and its own staging as they should be? Real git, a real origin. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GARDENER_SCHEMA_VERSION, GardenerRefusalSchema } from "../src/declare-gardener-protocol";
import { PUBLISH_DIRECTORY, PublishGardenerFingerprintsResultSchema, STAGE_FOLDER } from "../src/declare-publish-gardener-fingerprints";
import { nameControlArtifact } from "../src/name-control-evidence";
import { CONTROL_RUN_ID } from "./build-append-evidence";
import { answerAppend, PublishWorld } from "./build-publish-world";
import type { PublishCheckout } from "./build-publish-world";
import { removeCheckoutRoots } from "./build-gardener-service";
import { IDENTITY, LANDING_TIMEOUT_MS } from "./build-landing-fixture";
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
const who = `${IDENTITY.name} <${IDENTITY.email}>`;
const exists = (path: string) => stat(path).then(() => true, () => false);

// The plan job's evidence and the history job's, as the workflow leaves them in the download folder of a checkout.
async function prepared(): Promise<PublishCheckout> {
  const checkout = await world.checkout();
  await world.placeIncoming(checkout, [{ evidence: world.evidence.plan1 }, { evidence: world.evidence.history1 }]);
  return checkout;
}
const named = () => world.pathsOf(world.evidence.plan1, world.evidence.history1);
const sorted = (paths: readonly string[]) => [...paths].sort();
const tipOf = (checkout: PublishCheckout) => world.landing.tip(checkout.shard);
const onMain = (checkout: PublishCheckout) => sorted(world.git(checkout.shard.origin, "diff", "--name-only", checkout.revision, "main").trim().split("\n").filter(line => line !== ""));
// What the append must not change in the checkout it runs in: the index and the commit it is at.
const checkoutState = (checkout: PublishCheckout) => [world.git(checkout.root, "ls-files", "--stage"), world.git(checkout.root, "rev-parse", "HEAD")];
const refusalOf = (reply: unknown) => GardenerRefusalSchema.parse(reply);

describe("the evidence of the run's jobs", () => {
  test("lands as one commit by the committed identity, replies in the delivery's own words, and leaves the checkout and its staging as they were", async () => {
    const checkout = await prepared();
    const before = checkoutState(checkout);
    const heldAt: string[] = [];

    const reply = PublishGardenerFingerprintsResultSchema.parse(await answerAppend(checkout, BODY, { holdOpen: () => { heldAt.push(tipOf(checkout)); } }));

    const tip = tipOf(checkout);
    expect(reply).toEqual({
      version: GARDENER_SCHEMA_VERSION, status: "published", landing: "landed", candidate: tip, base: checkout.revision, observed_tip: tip,
      push_count: 1, refusal_paths: [], evidence_files: named(),
    });
    // The route held its connection open once, and before it pushed: main was still at the revision then.
    expect(heldAt).toEqual([checkout.revision]);
    expect(onMain(checkout)).toEqual(sorted(named()));
    expect(world.git(checkout.shard.origin, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", "main").trim()).toBe(`${who}|${who}|gardener control evidence: 2026-11-30`);
    expect(world.git(checkout.shard.origin, "rev-list", "--count", "main").trim()).toBe("2");
    expect(checkoutState(checkout)).toEqual(before);
    expect(await exists(join(checkout.root, ...PUBLISH_DIRECTORY.split("/"), STAGE_FOLDER))).toBe(false);
  }, LANDING_TIMEOUT_MS);

  test("lands the files of a first try beside a second try's, each job named by the attempt it ran in", async () => {
    const checkout = await world.checkout();
    await world.placeIncoming(checkout, [{ evidence: world.evidence.plan1 }, { evidence: world.evidence.history2 }]);

    const reply = PublishGardenerFingerprintsResultSchema.parse(await answerAppend(checkout, { plan_attempt: 1, history_attempt: 2 }, { attempt: 2 }));

    expect(reply.landing).toBe("landed");
    expect(onMain(checkout)).toEqual(sorted(world.pathsOf(world.evidence.plan1, world.evidence.history2)));
  }, LANDING_TIMEOUT_MS);

  test("is found already on main by a second run, which pushes nothing and leaves the history as the first left it", async () => {
    const checkout = await prepared();
    await answerAppend(checkout, BODY);
    const [tip, commits] = [tipOf(checkout), world.git(checkout.shard.origin, "rev-list", "--count", "main")];

    const again = PublishGardenerFingerprintsResultSchema.parse(await answerAppend(checkout, BODY));

    expect(again).toEqual({
      version: GARDENER_SCHEMA_VERSION, status: "published", landing: "already-on-main", candidate: null, base: null, observed_tip: tip,
      push_count: 0, refusal_paths: [], evidence_files: named(),
    });
    expect([tipOf(checkout), world.git(checkout.shard.origin, "rev-list", "--count", "main")]).toEqual([tip, commits]);
  }, LANDING_TIMEOUT_MS);

  test("lands nothing when no job named evidence, and says so as no changes", async () => {
    const checkout = await world.checkout();
    const before = tipOf(checkout);

    const reply = PublishGardenerFingerprintsResultSchema.parse(await answerAppend(checkout, { plan_attempt: null, history_attempt: null }));

    expect(reply).toMatchObject({ landing: "no-changes", candidate: null, base: null, observed_tip: null, push_count: 0, evidence_files: [] });
    expect(tipOf(checkout)).toBe(before);
  }, LANDING_TIMEOUT_MS);

  test("is refused whole as unsafe when main already holds other bytes at one of its identities, and the other writer's bytes stay", async () => {
    const checkout = await prepared();
    const [collision] = named();
    if (collision === undefined) throw new Error("The evidence has files");
    const occupied = world.landing.advance(checkout.shard, { write: { [collision]: "conflicting bytes\n" } }, "occupy an immutable control path");

    const reply = PublishGardenerFingerprintsResultSchema.parse(await answerAppend(checkout, BODY));

    expect(reply).toMatchObject({ landing: "integrity-refused", candidate: null, observed_tip: occupied, push_count: 0, refusal_paths: [collision], evidence_files: named() });
    expect([tipOf(checkout), world.landing.onOrigin(checkout.shard, collision)]).toEqual([occupied, "conflicting bytes\n"]);
  }, LANDING_TIMEOUT_MS);

  test("fails to prepare when the checkout has no origin to fetch main from, and says so in the delivery's word with nothing pushed", async () => {
    const checkout = await prepared();
    world.git(checkout.root, "remote", "remove", "origin");
    const before = tipOf(checkout);

    const reply = PublishGardenerFingerprintsResultSchema.parse(await answerAppend(checkout, BODY));

    expect(reply).toMatchObject({ landing: "preparation-failure", candidate: null, base: null, push_count: 0, refusal_paths: [], evidence_files: named() });
    expect(tipOf(checkout)).toBe(before);
  }, LANDING_TIMEOUT_MS);
});

describe("a command the route refuses", () => {
  test.each([
    ["has no keys", {}],
    ["leaves a runner out", { plan_attempt: 1 }],
    ["names attempt 0", { plan_attempt: 0, history_attempt: null }],
    ["names a negative attempt", { plan_attempt: -1, history_attempt: null }],
    ["names a path in an attempt", { plan_attempt: "../state/raw", history_attempt: null }],
    ["carries a key it does not declare", { ...BODY, incoming: "elsewhere" }],
    ["is not an object", [1, null]],
    ["is null", null],
  ])("that %s is refused as INPUT, and nothing is read or landed", async (_name, body) => {
    const checkout = await prepared();
    const before = tipOf(checkout);
    let held = 0;

    const refusal = refusalOf(await answerAppend(checkout, body, { holdOpen: () => { held += 1; } }));

    expect(refusal).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "INPUT" });
    // A command turned away at the door has no work to hold its connection open for.
    expect(held).toBe(0);
    expect(tipOf(checkout)).toBe(before);
    expect(await exists(join(checkout.root, ...PUBLISH_DIRECTORY.split("/"), STAGE_FOLDER))).toBe(false);
  }, LANDING_TIMEOUT_MS);

  test("whose evidence fails a check is refused as CHECK_REFUSED, naming the check and the job, and nothing lands or stays staged", async () => {
    const checkout = await prepared();
    const path = join(checkout.incoming, nameControlArtifact("plan", CONTROL_RUN_ID, 1), world.pathsOf(world.evidence.plan1)[1] ?? "");
    await writeFile(path, Buffer.concat([await readFile(path), Buffer.from("x")]));
    const before = tipOf(checkout);

    const refusal = refusalOf(await answerAppend(checkout, BODY));

    expect(refusal).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "CHECK_REFUSED", check: { id: "bytes-changed", job: "plan" } });
    expect(tipOf(checkout)).toBe(before);
    expect(await exists(join(checkout.root, ...PUBLISH_DIRECTORY.split("/"), STAGE_FOLDER))).toBe(false);
  }, LANDING_TIMEOUT_MS);

  test("when the checkout is not at the revision the run named is refused as CHECK_REFUSED naming no job", async () => {
    const checkout = await prepared();

    const refusal = refusalOf(await answerAppend(checkout, BODY, { startup: { revision: "f".repeat(40) } }));

    expect(refusal).toMatchObject({ code: "CHECK_REFUSED", check: { id: "not-on-revision", job: null } });
  }, LANDING_TIMEOUT_MS);

  test("that names an attempt past the run's own is refused as CHECK_REFUSED, naming the job", async () => {
    const checkout = await prepared();

    const refusal = refusalOf(await answerAppend(checkout, { plan_attempt: 2, history_attempt: null }));

    expect(refusal).toMatchObject({ code: "CHECK_REFUSED", check: { id: "attempt-outside-run", job: "plan" } });
  }, LANDING_TIMEOUT_MS);

  test.each([
    ["a retry policy that is missing", "config/push-retry.json", undefined, "missing"],
    ["a retry policy that is not JSON", "config/push-retry.json", "not json", "not-json"],
    ["an identity that is missing", "config/data-delivery.json", undefined, "missing"],
    ["an identity that breaks its contract", "config/data-delivery.json", JSON.stringify({ name: "someone" }), "invalid_type@email"],
  ])("with %s is refused as CONFIG_REFUSED, naming the file and the closed rule, before any file is read", async (_name, file, text, rule) => {
    const checkout = await prepared();
    const path = join(checkout.root, ...file.split("/"));
    if (text === undefined) await Bun.file(path).delete();
    else await writeFile(path, text);
    const before = tipOf(checkout);

    const refusal = refusalOf(await answerAppend(checkout, BODY));

    expect(refusal).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "CONFIG_REFUSED", declaration: { file, rule } });
    expect(tipOf(checkout)).toBe(before);
  }, LANDING_TIMEOUT_MS);

  test("whose owner stopped waiting before the landing is refused as CANCELLED, and no push is started", async () => {
    const checkout = await prepared();
    const stopped = new AbortController();
    stopped.abort();
    const before = tipOf(checkout);

    const refusal = refusalOf(await answerAppend(checkout, BODY, { signal: stopped.signal }));

    expect(refusal).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "CANCELLED" });
    expect(tipOf(checkout)).toBe(before);
    expect(await exists(join(checkout.root, ...PUBLISH_DIRECTORY.split("/"), STAGE_FOLDER))).toBe(false);
  }, LANDING_TIMEOUT_MS);
});
