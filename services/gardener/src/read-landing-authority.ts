/** Which retry policy and which committer identity does a landing run under, read from the committed config? */
import { PushRetrySchema } from "@idhazh/data-delivery";
import type { PushRetry, SafePersistDataCommitter } from "@idhazh/data-delivery";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { nameContractRule } from "./name-contract-rule";
import { readCommittedJson } from "./read-committed-json";
import { readPublicationIdentity } from "./read-publication-identity";

// The committed file that says how long a rejected push waits and when a job stops trying. The committed identity,
// `config/data-delivery.json`, is named by `readPublicationIdentity`.
const RETRY_FILE = "config/push-retry.json";

/** What a landing is authorised by besides the folders it may change, which the caller adds. */
export type LandingAuthority = Readonly<{
  retry: PushRetry;
  committer: SafePersistDataCommitter;
  // The job the retry deadline is looked up by; the policy's own `default` when it names none.
  task_key: string;
  // The most pushes one landing makes. Absent leaves only the deadline.
  max_pushes?: number;
}>;

/**
 * The retry policy and committer identity a landing in `root`, the checkout, runs under. Both are committed files and
 * both are read before any work starts, so a missing or invalid one is a refused config that names the file and one
 * closed rule, where Python let a missing identity ride into the landing as a failed preparation.
 */
export async function readLandingAuthority(root: string, options: { taskKey: string; maxPushes?: number }): Promise<LandingAuthority> {
  const retry = PushRetrySchema.safeParse(await readCommittedJson(root, RETRY_FILE));
  if (!retry.success) throw new GardenerDeclarationRefusal(RETRY_FILE, nameContractRule(PushRetrySchema, retry.error));
  const committer = await readPublicationIdentity(root);
  return {
    retry: retry.data,
    committer,
    task_key: options.taskKey,
    ...(options.maxPushes === undefined ? {} : { max_pushes: options.maxPushes }),
  };
}
