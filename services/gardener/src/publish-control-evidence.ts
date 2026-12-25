/** How does one append of control evidence run, from a request the route accepted to the landing on main and the files it carried? */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { admitNamedControlEvidence, admitOwnControlEvidence } from "./admit-control-evidence";
import { GARDENER_SCHEMA_VERSION } from "./declare-gardener-protocol";
import { INCOMING_FOLDER, PublishGardenerFingerprintsResultSchema, STAGE_FOLDER } from "./declare-publish-gardener-fingerprints";
import type { PublishGardenerFingerprintsRequest, PublishGardenerFingerprintsResult } from "./declare-publish-gardener-fingerprints";
import { landControlEvidence } from "./land-control-evidence";
import { APPEND_JOB, nameControlOpening } from "./name-control-evidence";
import type { ControlRun } from "./name-control-evidence";
import { loadControlRegistry } from "./read-control-evidence";
import type { PublishStartup } from "./read-gardener-startup";
import { readLandingAuthority } from "./read-landing-authority";
import { readLedgerCatalog } from "./read-ledger-catalog";
import { createGitRunner } from "./run-git";
import { CONTROL_BUNDLE_FOLDER, runMeasuredControlTask } from "./run-measured-control-task";
import { stageControlEvidence } from "./stage-control-evidence";

// The commit the checkout is at, or the empty word when git cannot say: a checkout that has no commit is not at the revision either.
async function readCheckoutHead(root: string): Promise<string> {
  const head = await createGitRunner(root)(["rev-parse", "--verify", "--quiet", "HEAD"]);
  return head.code === 0 ? head.stdout.trim() : "";
}

/**
 * Append the control evidence the run's jobs uploaded, and this job's own, to main. The committed authority and the
 * registry are read first, so a broken one refuses before any work. The guarded work, which is what the job's own
 * `prepare-control-append` reading times, is to check the checkout is at the revision, verify every file the named jobs
 * uploaded and stage them; it is measured when the startup asks, and a measurement that fails never changes it. The
 * job's own opening and reading, as it kept them, are admitted after the work closes and join the same single landing,
 * which is not measured, because a reading cannot time its own push. Nothing is landed when anything is refused, and
 * what was staged is removed whichever way this ends.
 */
export async function publishControlEvidence(input: {
  root: string;
  startup: PublishStartup;
  signal: AbortSignal;
  request: PublishGardenerFingerprintsRequest;
}): Promise<PublishGardenerFingerprintsResult> {
  const { root, startup, signal } = input;
  const config = join(root, "config");
  const authority = await readLandingAuthority(root, { taskKey: APPEND_JOB });
  // The catalog read is the one that refuses a broken registry by its file and a closed word, so the control registry reads a file it has seen valid.
  await readLedgerCatalog(config);
  const registry = await loadControlRegistry(config);
  const directory = join(root, startup.directory);
  const stageRoot = join(directory, STAGE_FOLDER);
  const run: ControlRun = { run_id: startup.run_id, attempt: startup.run.attempt, revision: startup.revision };
  try {
    const admitNamed = async () => {
      const files = await admitNamedControlEvidence({
        incoming: join(directory, INCOMING_FOLDER), head: await readCheckoutHead(root), run,
        attempts: { plan: input.request.plan_attempt, history: input.request.history_attempt }, registry,
      });
      await stageControlEvidence(stageRoot, files);
      return files;
    };
    const named = startup.measure
      ? await runMeasuredControlTask({
        root, startup, control: { run_id: startup.run_id }, job: APPEND_JOB, operation: "prepare-control-append", signal, work: admitNamed,
      })
      : await admitNamed();
    const own = startup.measure ? await admitOwnControlEvidence({ bundle: join(directory, CONTROL_BUNDLE_FOLDER), run, registry, held: named }) : [];
    await stageControlEvidence(stageRoot, own);
    const files = [...named, ...own];
    // A push the owner has stopped waiting for is never started.
    signal.throwIfAborted();
    const landing = await landControlEvidence({
      root, stageRoot, revision: startup.revision, day: nameControlOpening(APPEND_JOB, run).date, files, authority,
    });
    return PublishGardenerFingerprintsResultSchema.parse({
      version: GARDENER_SCHEMA_VERSION, status: "published", landing: landing.outcome, candidate: landing.candidate, base: landing.base,
      observed_tip: landing.observed_tip, push_count: landing.push_count, refusal_paths: landing.refusal_paths,
      evidence_files: files.map(file => file.path),
    });
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
}
