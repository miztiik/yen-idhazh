/** Run one trial runner's native Work shards inside a single admitted serving owner. */
import { DateStampSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { runAdmittedServing } from "@idhazh/llama-serving/admitted-task";
import { z } from "zod";
import { runTrustedServingCommand, ServingCommandFailed } from "../../llama-serving/src/run-trusted-serving-command";
import { admitDigestServing } from "../src/admit-digest-serving";
import { proveDigestServing } from "../src/prove-digest-serving";
import { digestTrialCaseLayout } from "../src/read-digest-trial-policy";
import { retainDigestServingLifecycle } from "../src/retain-digest-serving-lifecycle";
import { WorkActionsSchema } from "./read-workflow-digest-shard";

if (import.meta.main) {
  const env = process.env;
  const root = process.cwd();
  const { id, configRoot } = digestTrialCaseLayout(root, env.TEST_CASE);
  const input = z.object({
    RUN_DATE: DateStampSchema, RUNNER: z.string().regex(/^(0|[1-9]\d*)$/u),
    DISPATCH_COUNT: z.string().regex(/^[1-9]\d*$/u), FAITHFULNESS: z.enum(["true", "false"]),
  }).parse(env);
  const actions = WorkActionsSchema.parse(env);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await runAdmittedServing({
      ...admitDigestServing(env), root, configRoot, signal: controller.signal,
      prove: task => proveDigestServing(root, configRoot, task),
      retainLifecycle: retainDigestServingLifecycle(root),
      use: task => runTrustedServingCommand(root, [
        "python3", "backend/utilities/pipeline_test_case.py", "run", id, input.RUN_DATE, "--runner", input.RUNNER,
        "--execution", actions.GITHUB_RUN_ID, "--commit", actions.GITHUB_SHA, "--dispatch-count", input.DISPATCH_COUNT,
        ...(input.FAITHFULNESS === "true" ? ["--faithfulness"] : []),
      ], task),
    });
  } catch (error) {
    writeEventLine({ event: "digest_trial_failed", case: id, runner: Number(input.RUNNER) });
    process.exitCode = error instanceof ServingCommandFailed ? error.exitCode : 1;
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
