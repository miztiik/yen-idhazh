/** Which real checkout, origin, native evidence and startup do the append tests of the route and the owner build, and where do they put them? */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { publishGardenerFingerprintsRoute } from "../src/answer-publish-gardener-fingerprints";
import { INCOMING_FOLDER, PUBLISH_DIRECTORY } from "../src/declare-publish-gardener-fingerprints";
import { APPEND_JOB, nameControlOpening, nameControlTask } from "../src/name-control-evidence";
import { loadControlRegistry, readControlReceipt } from "../src/read-control-evidence";
import type { PublishStartup } from "../src/read-gardener-startup";
import { CONTROL_BUNDLE_FOLDER } from "../src/run-measured-control-task";
import { buildIncoming, CONTROL_RUN_ID, writeNativeJobs } from "./build-append-evidence";
import type { IncomingArtifact, NativeJobEvidence } from "./build-append-evidence";
import { buildPublishStartup, COMMITTED_CONFIG, writeMachineConfig, writeServiceConfig } from "./build-gardener-service";
import { LandingWorld, SEEDED } from "./build-landing-fixture";
import type { LandingShard } from "./build-landing-fixture";

/** Every append of these tests names the same control run, and the job that appends is in the first attempt of it unless a test says otherwise. */
export const GITHUB_RUN_ID = "17";

export type PublishCheckout = Readonly<{
  shard: LandingShard;
  /** The checkout the route and the owner run in. */
  root: string;
  /** Where the workflow downloads the artifacts, under the role's private folder. */
  incoming: string;
  revision: string;
}>;

export type CheckoutOptions = Readonly<{
  // The service settings and listener map a real child reads, with free ports.
  service?: boolean;
  // The machine listener's own files, so the append can be timed, with the options `writeMachineConfig` takes.
  machine?: boolean | { fingerprint?: boolean; fingerprintInputBytes?: number };
  // The seconds a connection may be idle, where a test needs the listener's bound to be short.
  idleTimeoutSeconds?: number;
}>;

/**
 * One origin that every checkout of the world is a clone of, and the native evidence of the runners an append names, written
 * for the commit that origin is at, so a checkout's `HEAD` is the revision the evidence carries.
 */
export class PublishWorld {
  private constructor(readonly landing: LandingWorld, readonly revision: string, readonly evidence: Readonly<Record<"plan1" | "history1" | "history2", NativeJobEvidence>>) {}

  static async create(): Promise<PublishWorld> {
    const registry = await readFile(join(COMMITTED_CONFIG, "ledgers.json"), "utf8");
    const landing = await LandingWorld.create({ ...SEEDED, ".gitignore": "*.skip\nbackend/var/\n", "config/ledgers.json": registry });
    const revision = landing.revisionOf(landing.shard());
    const history = [{ operation: "check-history-eligibility", outcome: "success" }, { operation: "squash-main-history", outcome: "success" }] as const;
    const [plan1, history1, history2] = await writeNativeJobs([
      { job: "plan", attempt: 1, revision, tasks: [{ operation: "plan", outcome: "success" }] },
      { job: "history", attempt: 1, revision, tasks: history },
      { job: "history", attempt: 2, revision, tasks: history },
    ]);
    if (plan1 === undefined || history1 === undefined || history2 === undefined) throw new Error("The native evidence writer answered every run it was given");
    return new PublishWorld(landing, revision, { plan1, history1, history2 });
  }

  /** A checkout of its own, which is a clone of the world's origin. */
  async checkout(options: CheckoutOptions = {}): Promise<PublishCheckout> {
    const shard = this.landing.shard();
    const root = shard.checkout;
    if (options.service === true) {
      await writeServiceConfig(root);
      if (options.idleTimeoutSeconds !== undefined) {
        const path = join(root, "config", "hono-server.json");
        const listeners = JSON.parse(await readFile(path, "utf8"));
        listeners.idle_timeout_seconds = options.idleTimeoutSeconds;
        await writeFile(path, JSON.stringify(listeners));
      }
    }
    if (options.machine !== undefined && options.machine !== false) await writeMachineConfig(root, options.machine === true ? {} : options.machine);
    return { shard, root, incoming: join(root, ...PUBLISH_DIRECTORY.split("/"), INCOMING_FOLDER), revision: this.revision };
  }

  /** The download folder the workflow leaves in a checkout, holding these artifacts. */
  placeIncoming(checkout: PublishCheckout, artifacts: readonly IncomingArtifact[], layout: "folders" | "flat" = "folders"): Promise<string> {
    return buildIncoming(artifacts, layout, checkout.incoming);
  }

  /** The files an append of these runners lands, as the paths the evidence is filed at: each runner's opening, then its readings. */
  pathsOf(...runners: readonly NativeJobEvidence[]): string[] {
    return runners.flatMap(runner => [`state/${runner.openingEvidence.file.path}`, ...runner.tasks.map(task => `state/${task.evidence.file.path}`)]);
  }

  git(cwd: string, ...args: string[]): string {
    return this.landing.git(cwd, ...args);
  }

  close(): void {
    this.landing.close();
  }
}

/** The startup the owner builds for an append in this checkout, in the given attempt of the run, before a test changes the one thing it tests. */
export function buildAppendStartup(checkout: PublishCheckout, changes: Record<string, unknown> = {}, attempt = 1): PublishStartup {
  return buildPublishStartup({
    directory: PUBLISH_DIRECTORY, revision: checkout.revision, run_id: CONTROL_RUN_ID, measure: false,
    run: { run_id: GITHUB_RUN_ID, attempt, started_at: new Date().toISOString(), context: createRootContext() },
    ...changes,
  });
}

/** The route's answer to one command, in this checkout, with nothing of the owner or the child around it. A route that holds its connection open calls `holdOpen`, which a test can count. */
export function answerAppend(
  checkout: PublishCheckout, body: unknown,
  options: { startup?: Record<string, unknown>; signal?: AbortSignal; attempt?: number; holdOpen?: () => void } = {},
): Promise<unknown> {
  return publishGardenerFingerprintsRoute.answer(body, {
    root: checkout.root, startup: buildAppendStartup(checkout, options.startup, options.attempt), signal: options.signal ?? new AbortController().signal,
    holdOpen: options.holdOpen ?? (() => {}),
  });
}

/** What the append kept of its own, read back through the verifier's own check: the opening, and the reading linked to it. */
export async function readOwnBundle(checkout: PublishCheckout, attempt = 1) {
  const registry = await loadControlRegistry(join(checkout.root, "config"));
  const opening = nameControlOpening(APPEND_JOB, { run_id: CONTROL_RUN_ID, attempt, revision: checkout.revision });
  const bundle = join(checkout.root, ...PUBLISH_DIRECTORY.split("/"), CONTROL_BUNDLE_FOLDER);
  const kept = await readControlReceipt({ root: bundle, file: opening, registry });
  const reading = await readControlReceipt({ root: bundle, file: nameControlTask(opening, "prepare-control-append"), registry, hostUnit: kept?.envelope.unit_id ?? null });
  return { kept, reading, bundle };
}
