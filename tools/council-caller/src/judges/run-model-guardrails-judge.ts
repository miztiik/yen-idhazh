/** How does the council run the model guardrails judge? */
import { GUARDRAILS_JUDGE_ID, PreparedJudgeStartupSchema } from "@idhazh/model-guardrails/prepared-contracts";
import type { PreparedJudgeResult } from "@idhazh/model-guardrails/prepared-contracts";
import { councilShardSlots, readPreparedCanaryShard } from "@idhazh/model-guardrails/prepared-files";
import { settleCouncilGuardrails } from "@idhazh/model-guardrails/settlement";
import { exportPreparedShard } from "../write-council-shard-bundle";
import type { CouncilJudge } from "./declare-council-judge";

export const modelGuardrailsJudge: CouncilJudge<"guardrails-api"> = {
  id: GUARDRAILS_JUDGE_ID,
  worker: "guardrails-api",
  routingVersion: "2026-12-06",
  ledgers: ["canary-verdicts"],
  async load({ configRoot, roster, readLedger }) {
    const { loadGuardrailsPreparation } = await import("@idhazh/model-guardrails/preparation");
    const judge = await loadGuardrailsPreparation(configRoot, readLedger);
    return { ...judge, width: Math.min(roster.shards, judge.shards) };
  },
  checkInput: readPreparedCanaryShard,
  shardFiles: (cell, trial) => [councilShardSlots(cell, trial).verdict],
  async runShard(run) {
    const { root, cell, trial, signal, servingBinding, timing, assertModelOwnership } = run;
    const checkPrepared = run.guardInput(() =>
      readPreparedCanaryShard(root, cell, trial, run.startup.identity.preparation_sha256));
    await checkPrepared();
    const startup = PreparedJudgeStartupSchema.parse(run.startup);
    const request = run.request ?? (await import("../request-guardrails-worker")).requestGuardrailsWorker;
    return request({
      root, prepared: startup, signal, servingBinding,
      use: run.supervise(startup, checkPrepared, async (result: PreparedJudgeResult, workSignal) => {
        const checked = await checkPrepared();
        return exportPreparedShard({
          root, startup, result, timing, checked, signal: workSignal, assertModelOwnership,
        }).catch(run.refuseOutput);
      }),
    });
  },
  openSettlement: ({ root, readLedger }) => async ({ cell, trial, preparation, preparationHash, returns }, save) => {
    // Both canary ledgers are read even on a day with no work, so their evidence is verified every night.
    await readLedger("canary-runs", [cell.date]);
    await readLedger("canary-verdicts", [cell.date]);
    if (preparation.receipt.state === "no_work") return false;
    return settleCouncilGuardrails({ root, cell, trial, preparationHash, shards: returns, save });
  },
  runtimeModules: [
    () => import("@idhazh/model-guardrails/preparation"),
    () => import("../../../../services/model-guardrails/scripts/serve-guardrails-api"),
  ],
};
