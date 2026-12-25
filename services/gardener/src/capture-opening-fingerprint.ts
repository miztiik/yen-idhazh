/** Which hardware row does an operator's run file before its first task, when the app config asks for one? */
import { join } from "node:path";
import { HOST_FINGERPRINT_PRODUCER } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadConfig, loadSettings, persistFingerprint } from "@idhazh/host-fingerprints";
import { SHARD_JOB } from "./declare-shard-run";
import type { ShardIdentity } from "./declare-shard-run";
import { STATE_DIRNAME } from "./name-ledger-folders";
import { CODE_ROOT } from "./name-operator-places";
import { nameErrorType } from "./report-gardener-failure";

// The pipeline a Gardener shard's hardware row names; its task and job are the shard's job.
const PIPELINE = "gardener";

export type OpeningCapture = Readonly<{
  // The checkout the run writes into, whose ledger registry places the row.
  repoRoot: string;
  // The config folder whose app config says whether to take the reading at all.
  configDir: string;
  identity: ShardIdentity;
}>;

/**
 * File this machine's opening reading, and hand back the files written, which a refused
 * shard removes again. The reading is an instrument: a failure to take it is said and never fails the run.
 */
export async function captureOpeningFingerprint({ repoRoot, configDir, identity }: OpeningCapture): Promise<readonly string[]> {
  const outputRoot = join(repoRoot, STATE_DIRNAME);
  try {
    // The controls of the reading belong to the code that takes it, and the switch to the config of the run.
    const [config, settings] = await Promise.all([
      loadConfig(join(CODE_ROOT, "config", "host-fingerprints.json")),
      loadSettings(join(configDir, "idhazh.json")),
    ]);
    const captured = await persistFingerprint({
      date: identity.run_id.slice(0, 10),
      writer: {
        run_id: identity.run_id, attempt: identity.attempt, job: SHARD_JOB, shard: identity.shard,
        pipeline_name: PIPELINE, task_name: SHARD_JOB, producer: HOST_FINGERPRINT_PRODUCER, git_sha: identity.revision,
      },
    }, config, settings, { outputRoot, registryPath: join(repoRoot, "config", "ledgers.json"), cliSelf: true });
    return captured.files.map(file => join(outputRoot, file.path));
  } catch (error) {
    const message = `opening fingerprint unavailable for ${SHARD_JOB}: ${nameErrorType(error)}`;
    writeLogLine(process.env.GITHUB_ACTIONS === "true"
      ? `::warning title=Task Performance::${message}`
      : `Task Performance: ${message}`);
    return [];
  }
}
