/** Which sealed folders did this dispatch's test cases upload, and land on main what they hold. */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DateStampSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { z } from "zod";
import { landDigestTrialShards } from "../../digest-publisher/src/land-digest-trial-shards";
import { countDigestTrialShards } from "../src/derive-digest-trial-matrix";
import { readDigestTrialPolicy, type DigestTrialPolicy } from "../src/read-digest-trial-policy";
import { WorkActionsSchema } from "./read-workflow-digest-shard";
import { SEALED_RECEIPTS_DIRECTORY } from "./record-work-shard-evidence";

/** Every declared case and shard, named from config rather than found by listing the download. */
export function listSealedTrialShards(policy: DigestTrialPolicy, receipts: string) {
  return policy.test_cases.flatMap(({ id }) => Array.from({ length: countDigestTrialShards(policy) }, (_unused, shard) =>
    ({ testCase: id, shard, directory: join(receipts, id, String(shard), SEALED_RECEIPTS_DIRECTORY) })));
}

if (import.meta.main) {
  const root = process.cwd();
  const { values } = parseArgs({ args: Bun.argv.slice(2), strict: true, options: { receipts: { type: "string" } } });
  const actions = WorkActionsSchema.parse(process.env);
  const date = DateStampSchema.parse(process.env.RUN_DATE);
  const result = await landDigestTrialShards({
    repository: root, revision: actions.GITHUB_SHA,
    run: { runId: `${date}-${actions.GITHUB_RUN_ID}`, attempt: actions.GITHUB_RUN_ATTEMPT, date },
    sealed: listSealedTrialShards(await readDigestTrialPolicy(root), resolve(root, z.string().min(1).parse(values.receipts))),
    scratchParent: join(root, "backend", "var"),
  });
  writeEventLine({ event: "digest_trial_results_landed", ...result });
  if (!result.ok) process.exitCode = 1;
}
