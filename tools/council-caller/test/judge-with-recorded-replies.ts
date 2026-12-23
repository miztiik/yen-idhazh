/** Judge the oracle's prepared canary shard through the real shard runner, with the model's recorded replies. */
import { createGuardrailsApp } from "@idhazh/model-guardrails/app";
import { JUDGE_PREPARED_CANARY_SHARD_PATH } from "@idhazh/model-guardrails/paths";
import { prepareCanaryJudge } from "@idhazh/model-guardrails/prepared-judge";
import { readJudgeReply } from "../src/request-guardrails-worker";
import { runCouncilShard } from "../src/run-council-shard";
import type { prepareOracle } from "./prepare-council-oracle";
import { recordedGuardrails, replayGuardrailsReplies } from "./replay-guardrails-replies";
import { bindRecordedCouncilServing } from "./bind-recorded-council-serving";

export async function judgeWithRecordedReplies(oracle: Awaited<ReturnType<typeof prepareOracle>>) {
  const { root, config } = oracle;
  oracle.verify();
  const replay = replayGuardrailsReplies(await recordedGuardrails());
  const signal = new AbortController().signal;
  return runCouncilShard({
    root, env: oracle.workerEnv(), signal, serving: await bindRecordedCouncilServing(oracle.workerEnv(), signal),
    request: async ({ prepared: startup, use }) => {
      const app = createGuardrailsApp({
        config, prepared: await prepareCanaryJudge({ root, startup, canaries: config.knownCanaries, complete: replay.complete }),
      });
      const post = () => new Request(`http://127.0.0.1${JUDGE_PREPARED_CANARY_SHARD_PATH}`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(startup.identity), signal,
      });
      try {
        return await use({ pid: process.pid, signal, request: async () => readJudgeReply(await app.fetch(post()), startup.identity) });
      } finally { await app.close(); }
    },
  });
}
