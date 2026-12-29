/** Does a real publish-role child serve its owner one command and only the routes of its own role, answer a refusal by its code and a landing by its word, and stop clean? */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { createServerEvidenceSchema, serverEvidenceFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { z } from "zod";
import { captureGardenerFailure } from "../src/capture-gardener-failure";
import { loadGardenerDiagnosticDecoder } from "../src/decode-gardener-diagnostic";
import {
  GARDENER_LEASE_BYTES, GARDENER_LEASE_HEADER, GARDENER_ROUTES, GARDENER_SCHEMA_VERSION, GardenerHealthSchema, GardenerRefusalSchema,
} from "../src/declare-gardener-protocol";
import { PUBLISH_DIRECTORY, PublishGardenerFingerprintsResultSchema } from "../src/declare-publish-gardener-fingerprints";
import { nameControlArtifact } from "../src/name-control-evidence";
import { readGardenerServiceSettings } from "../src/read-gardener-service-settings";
import { GardenerListenerStartupSchema, readGardenerApiIdentity } from "../src/read-gardener-startup";
import { superviseGardenerTask } from "../src/supervise-gardener-task";
import { CONTROL_RUN_ID } from "./build-append-evidence";
import { GITHUB_RUN_ID, PublishWorld } from "./build-publish-world";
import type { PublishCheckout } from "./build-publish-world";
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

const decodeGardenerDiagnostic = await loadGardenerDiagnosticDecoder();
const PUBLISH_PATH = GARDENER_ROUTES["publish-gardener-fingerprints"].path;
const HEALTH_PATH = GARDENER_ROUTES["get-gardener-health"].path;
const SCHEMA_PATH = GARDENER_ROUTES["get-gardener-schema"].path;
const BODY = { plan_attempt: 1, history_attempt: 1 };
const named = () => world.pathsOf(world.evidence.plan1, world.evidence.history1);

async function prepared(): Promise<PublishCheckout> {
  const checkout = await world.checkout({ service: true });
  await world.placeIncoming(checkout, [{ evidence: world.evidence.plan1 }, { evidence: world.evidence.history1 }]);
  return checkout;
}

// The owner's own supervisor, which starts a real child for the publish role and sends it one command.
async function askChild(checkout: PublishCheckout, body: unknown) {
  const { root } = checkout;
  const committed = await loadHonoSettings(root, "gardener");
  return superviseGardenerTask({
    root, settings: await readGardenerServiceSettings(root), signal: AbortSignal.timeout(committed.supervision.readiness_timeout_ms * 2),
    startup: {
      group: "gardener", role: "publish-fingerprints", server: committed, directory: PUBLISH_DIRECTORY, revision: checkout.revision,
      today: "2026-12-22", writesAllowed: true, run_id: CONTROL_RUN_ID, measure: false,
      run: { run_id: GITHUB_RUN_ID, attempt: 1, started_at: new Date().toISOString(), context: createRootContext() },
    },
    route: "publish-gardener-fingerprints", body, result: PublishGardenerFingerprintsResultSchema, timeoutMs: 240_000,
  });
}

test("a publish-role child serves its owner one command and nothing of another job, and stops clean", async () => {
  const checkout = await world.checkout({ service: true });
  const { root } = checkout;
  const server = await loadHonoSettings(root, "gardener");
  const settings = await readGardenerServiceSettings(root);
  const run = { run_id: GITHUB_RUN_ID, attempt: 1, started_at: new Date().toISOString(), context: createRootContext() };
  const lease = randomBytes(GARDENER_LEASE_BYTES).toString("hex");
  const startup = GardenerListenerStartupSchema.parse({
    group: "gardener", role: "publish-fingerprints", nonce: randomUUID(), server, directory: PUBLISH_DIRECTORY, revision: checkout.revision,
    today: "2026-12-22", writesAllowed: true, run_id: CONTROL_RUN_ID, measure: false, run, lease,
  });
  const failure = captureGardenerFailure();
  const none = JSON.stringify({ plan_attempt: null, history_attempt: null });

  await superviseApiTask({
    root, startup, kind: "TYPESCRIPT_API", failure, supervision: server.supervision, maxControlBytes: settings.max_response_bytes,
    serverEntry: fileURLToPath(new URL("../src/serve-gardener.ts", import.meta.url)),
    evidenceSchema: createServerEvidenceSchema(z.never()),
    decodeDiagnostic: raw => decodeGardenerDiagnostic(raw, run.context),
    ready: (message, pid, signal) => readApiReadiness({
      message, signal, server, kind: "TYPESCRIPT_API", failure, context: run.context, expected: readGardenerApiIdentity(startup, pid),
    }),
    async request(origin, signal) {
      const leased = { ...writeTraceContext(run.context), [GARDENER_LEASE_HEADER]: lease };
      const get = (path: string) => fetch(new URL(path, origin), { headers: leased, signal });
      const send = (method: string, path: string, body: string) => fetch(new URL(path, origin), {
        method, body, headers: { "Content-Type": "application/json", ...leased }, signal,
      });
      const refusedAs = async (response: Response, status: number) => {
        expect(response.status).toBe(status);
        expect(GardenerRefusalSchema.parse(await response.json())).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "INPUT" });
      };

      expect(GardenerHealthSchema.parse(await (await get(HEALTH_PATH)).json())).toMatchObject({ role: "publish-fingerprints", command_accepted: false });
      // The role is served its own route and no other job's: the plan, the shard and the history routes are a 404 even though they are declared.
      for (const name of ["plan-gardener-shards", "run-gardener-shard", "squash-main-history", "get-main-history-squash-due"] as const) {
        const { method, path } = GARDENER_ROUTES[name];
        await refusedAs(method === "GET" ? await get(path) : await send(method, path, none), 404);
      }
      const wrongMethod = await get(PUBLISH_PATH);
      expect(wrongMethod.headers.get("allow")).toBe("POST");
      await refusedAs(wrongMethod, 405);

      // The schema describes this role's one route and no other's, derived from the contracts, and holds no secret.
      const schemaText = await (await get(SCHEMA_PATH)).text();
      const document = JSON.parse(schemaText);
      expect(Object.keys(document.paths).sort()).toEqual([HEALTH_PATH, PUBLISH_PATH, SCHEMA_PATH].sort());
      expect(Object.keys(document.components.schemas).sort()).toEqual([
        "GardenerHealth", "GardenerRefusal", "PublishGardenerFingerprintsRequest", "PublishGardenerFingerprintsResult",
      ]);
      const check = (document.components.schemas.GardenerRefusal.oneOf as { properties: Record<string, { const?: string; properties?: Record<string, unknown> }> }[])
        .find(member => member.properties.code?.const === "CHECK_REFUSED");
      expect(Object.keys(check?.properties.check?.properties ?? {}).sort()).toEqual(["id", "job"]);
      expect(schemaText).not.toContain(lease);
      expect(Buffer.byteLength(schemaText)).toBeLessThan(settings.max_response_bytes);

      // The one command is answered: with no job named, there is nothing to land, and the reply says so in the delivery's own word.
      const answered = await send("POST", PUBLISH_PATH, none);
      expect(answered.status).toBe(200);
      expect(PublishGardenerFingerprintsResultSchema.parse(await answered.json())).toMatchObject({ landing: "no-changes", evidence_files: [] });
      expect(GardenerHealthSchema.parse(await (await get(HEALTH_PATH)).json()).command_accepted).toBe(true);
      await refusedAs(await send("POST", PUBLISH_PATH, none), 409);
    },
  });

  const evidence = createServerEvidenceSchema(z.never()).parse(
    JSON.parse(await readFile(join(root, ...PUBLISH_DIRECTORY.split("/"), serverEvidenceFilename("gardener")), "utf8")),
  );
  expect(evidence).toMatchObject({ group: "gardener", startup: "ready", shutdown: "stopped", exit_code: 0, error_code: null, cleanup_error_code: null });
}, 300_000);

describe("a real child answers the landing the evidence earned, in the delivery's own word", () => {
  test("landed: the named evidence, as one commit on main", async () => {
    const checkout = await prepared();

    const reply = PublishGardenerFingerprintsResultSchema.parse(await askChild(checkout, BODY));

    const tip = world.landing.tip(checkout.shard);
    expect(reply).toMatchObject({ landing: "landed", candidate: tip, base: checkout.revision, push_count: 1, evidence_files: named() });
    expect(world.git(checkout.shard.origin, "diff", "--name-only", checkout.revision, "main").trim().split("\n").sort()).toEqual([...named()].sort());
  }, LANDING_TIMEOUT_MS);

  test("already-on-main: a second child finds the first one's landing and pushes nothing", async () => {
    const checkout = await prepared();
    await askChild(checkout, BODY);
    const tip = world.landing.tip(checkout.shard);

    const reply = PublishGardenerFingerprintsResultSchema.parse(await askChild(checkout, BODY));

    expect(reply).toMatchObject({ landing: "already-on-main", candidate: null, observed_tip: tip, push_count: 0 });
  }, LANDING_TIMEOUT_MS);

  test("integrity-refused: other bytes at an identity, named by their path, and the other writer's bytes stay", async () => {
    const checkout = await prepared();
    const [collision] = named();
    if (collision === undefined) throw new Error("The evidence has files");
    world.landing.advance(checkout.shard, { write: { [collision]: "conflicting bytes\n" } }, "occupy an immutable control path");

    const reply = PublishGardenerFingerprintsResultSchema.parse(await askChild(checkout, BODY));

    expect(reply).toMatchObject({ landing: "integrity-refused", refusal_paths: [collision], push_count: 0 });
    expect(world.landing.onOrigin(checkout.shard, collision)).toBe("conflicting bytes\n");
  }, LANDING_TIMEOUT_MS);

  test("preparation-failure: no origin to fetch main from, and nothing is pushed", async () => {
    const checkout = await prepared();
    world.git(checkout.root, "remote", "remove", "origin");

    const reply = PublishGardenerFingerprintsResultSchema.parse(await askChild(checkout, BODY));

    expect(reply).toMatchObject({ landing: "preparation-failure", candidate: null, push_count: 0 });
  }, LANDING_TIMEOUT_MS);
});

describe("a real child refuses by the code of what was wrong", () => {
  test("INPUT: a command that is not the contract's two attempts", async () => {
    const checkout = await prepared();

    expect(await askChild(checkout, { plan_attempt: 1 })).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "INPUT" });
  }, LANDING_TIMEOUT_MS);

  test("CHECK_REFUSED: evidence that fails a check, naming the check and the job, and nothing lands", async () => {
    const checkout = await prepared();
    const path = join(checkout.incoming, nameControlArtifact("plan", CONTROL_RUN_ID, 1), named()[0] ?? "");
    await writeFile(path, Buffer.concat([await readFile(path), Buffer.from("x")]));
    const before = world.landing.tip(checkout.shard);

    expect(await askChild(checkout, BODY)).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "refused", code: "CHECK_REFUSED", check: { id: "bytes-changed", job: "plan" } });
    expect(world.landing.tip(checkout.shard)).toBe(before);
  }, LANDING_TIMEOUT_MS);

  test("CONFIG_REFUSED: a committed policy that is missing, naming the file and the closed rule", async () => {
    const checkout = await prepared();
    await rm(join(checkout.root, "config", "push-retry.json"));

    expect(await askChild(checkout, BODY)).toEqual({
      version: GARDENER_SCHEMA_VERSION, status: "refused", code: "CONFIG_REFUSED", declaration: { file: "config/push-retry.json", rule: "missing" },
    });
  }, LANDING_TIMEOUT_MS);
});
