/** Run one trial runner's Work shards at once, inside a single admitted serving owner. */
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { DateStampSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { runAdmittedServing } from "@idhazh/llama-serving/admitted-task";
import { z } from "zod";
import { runTrustedServingCommand, ServingCommandFailed } from "../../llama-serving/src/run-trusted-serving-command";
import { admitDigestServing } from "../src/admit-digest-serving";
import { countDigestTrialShards, listDigestTrialShards } from "../src/derive-digest-trial-matrix";
import { proveDigestServing } from "../src/prove-digest-serving";
import { digestTrialCaseLayout, readDigestTrialPolicy, type DigestTrialPolicy } from "../src/read-digest-trial-policy";
import { retainDigestServingLifecycle } from "../src/retain-digest-serving-lifecycle";

/** The one file every case works; the plan job writes it before any runner starts. */
const SELECTED_ARTICLES = "backend/var/pipeline-tests/selected-articles.json";

const RunnerInput = z.object({
  RUN_DATE: DateStampSchema,
  RUNNER: z.string().regex(/^(0|[1-9]\d*)$/u).transform(Number),
  DISPATCH_COUNT: z.string().regex(/^[1-9]\d*$/u).transform(Number),
  FAITHFULNESS: z.enum(["true", "false"]),
});
type RunnerInput = z.infer<typeof RunnerInput>;

/** The dispatch asked for something this runner cannot serve, so no model server starts. */
export class DigestTrialRefused extends Error {}

export async function admitDigestTrialRunner(
  root: string, policy: DigestTrialPolicy, id: string, input: RunnerInput,
): Promise<number[]> {
  const testCase = policy.test_cases.find(item => item.enabled && item.id === id);
  const shards = testCase === undefined ? [] : listDigestTrialShards(policy, testCase, input.RUNNER);
  if (shards.length === 0 || input.DISPATCH_COUNT !== countDigestTrialShards(policy)) {
    throw new DigestTrialRefused("The trial runner is outside the configured matrix");
  }
  if (!await Bun.file(join(root, SELECTED_ARTICLES)).exists()) {
    throw new DigestTrialRefused(`The plan job writes ${SELECTED_ARTICLES} before every test case`);
  }
  return shards;
}

export function digestTrialShardCommand(
  id: string, shard: number, input: Pick<RunnerInput, "RUN_DATE" | "DISPATCH_COUNT" | "FAITHFULNESS">,
): [string, ...string[]] {
  return [
    "bun", "run", "--no-install", "services/digest-worker/scripts/run-private-digest-shard.ts", "trial",
    "--date", input.RUN_DATE, "--test-case", id, "--shard", String(shard),
    "--dispatch-count", String(input.DISPATCH_COUNT), "--selected-articles", SELECTED_ARTICLES,
    "--faithfulness", input.FAITHFULNESS,
  ];
}

if (import.meta.main) {
  const env = process.env;
  const root = process.cwd();
  const { id, configRoot } = digestTrialCaseLayout(root, env.TEST_CASE);
  const input = RunnerInput.parse(env);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let servingFailure: string | undefined;
  try {
    const shards = await admitDigestTrialRunner(root, await readDigestTrialPolicy(root), id, input);
    const run = join(root, "backend", "var", "run", input.RUN_DATE);
    const caseRun = join(dirname(configRoot), "run");
    await rm(run, { recursive: true, force: true });
    await rm(caseRun, { recursive: true, force: true });
    await mkdir(run, { recursive: true });
    const retain = retainDigestServingLifecycle(root);
    const started = performance.now();
    await runAdmittedServing({
      ...admitDigestServing(env), root, configRoot, signal: controller.signal,
      prove: task => proveDigestServing(root, configRoot, task),
      retainLifecycle: event => {
        if (event.data?.phase === "failed") servingFailure = event.data.code ?? undefined;
        retain(event);
      },
      // One process per shard against the one model server; every shard finishes before a failure is reported.
      use: async task => {
        const results = await Promise.allSettled(shards.map(shard =>
          runTrustedServingCommand(root, digestTrialShardCommand(id, shard, input), task)));
        const failed = results.find(result => result.status === "rejected");
        if (failed !== undefined) throw failed.reason;
      },
    });
    await rename(run, caseRun);
    writeEventLine({ event: "digest_trial_shards_worked", case: id, runner: input.RUNNER, shards,
      elapsed_ms: Math.round(performance.now() - started) });
  } catch (error) {
    writeEventLine({ event: "digest_trial_failed", case: id, runner: input.RUNNER, serving_failure: servingFailure,
      reason: error instanceof DigestTrialRefused ? error.message : error instanceof Error ? error.name : "unknown" });
    process.exitCode = error instanceof ServingCommandFailed ? error.exitCode : 1;
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
