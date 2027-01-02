/** How does the council run the content similarity judge? */
import { verifySimilarityOutput } from "@idhazh/content-similarity-judge/audit";
import { SIMILARITY_JUDGE_ID, SimilarityStartupSchema } from "@idhazh/content-similarity-judge/contracts";
import type { SimilarityResult } from "@idhazh/content-similarity-judge/contracts";
import { readPreparedPairs, similaritySlots } from "@idhazh/content-similarity-judge/prepared";
import { loadSimilaritySettlement } from "@idhazh/content-similarity-judge/settle";
import { exportVerifiedShard } from "../write-council-shard-bundle";
import type { CouncilJudge } from "./declare-council-judge";

export const contentSimilarityJudge: CouncilJudge<"similarity-api"> = {
  id: SIMILARITY_JUDGE_ID,
  worker: "similarity-api",
  routingVersion: "2026-12-07",
  ledgers: ["pair-verdicts", "threshold-history", "topic-tree-verdicts", "topic-metrics"],
  async load({ root, configRoot, roster, readLedger }) {
    const { loadSimilarityPreparation, openClusterDraw, readClusterDrawPlan, requireClusterPlanningFit } =
      await import("@idhazh/content-similarity-judge/preparation");
    const plan = await readClusterDrawPlan(root, configRoot);
    const judge = await loadSimilarityPreparation(root, configRoot, readLedger, plan.pairBudget);
    judge.checkFit(roster.shards, roster.shardSeconds);
    let cluster: ReturnType<typeof openClusterDraw> | undefined;
    return {
      ...judge, width: roster.shards,
      prepare: input => judge.prepare({
        ...input,
        connect: () => {
          if (!input.encoderReady) throw new Error("Council draw requires the prepared native encoder");
          return (cluster ??= openClusterDraw(root, plan, input.signal)).connection();
        },
      }),
      closePreparation: async () => { await cluster?.close(); },
      checkPlanningFit: (dates, minutes) => requireClusterPlanningFit(plan, dates, minutes),
    };
  },
  checkInput: readPreparedPairs,
  shardFiles: (cell, trial) => {
    const { verdict, runner, tree_verdict } = similaritySlots(cell, trial);
    return [verdict, runner, tree_verdict];
  },
  async runShard(run) {
    const { root, cell, trial, signal, servingBinding, timing, assertModelOwnership } = run;
    const checkPrepared = run.guardInput(() =>
      readPreparedPairs(root, cell, trial, run.startup.identity.preparation_sha256));
    await checkPrepared();
    const startup = SimilarityStartupSchema.parse(run.startup);
    const { requestSimilarityWorker } = await import("../request-similarity-worker");
    return requestSimilarityWorker({
      root, prepared: startup, signal, servingBinding,
      use: run.supervise(startup, checkPrepared, async (result: SimilarityResult, workSignal) => {
        const checked = await checkPrepared();
        const verified = await verifySimilarityOutput(root, startup, result, checked).catch(run.refuseOutput);
        return exportVerifiedShard({ root, startup, result, verified, timing, signal: workSignal, assertModelOwnership });
      }),
    });
  },
  openSettlement: ({ root, configRoot, readLedger }) => {
    let settlement: ReturnType<typeof loadSimilaritySettlement> | undefined;
    return async ({ cell, trial, preparation, preparationHash, returns }, save) => {
      if (preparation.receipt.state === "no_work") return false;
      const similarity = await (settlement ??= loadSimilaritySettlement({ root, configRoot, readLedger }));
      const result = await similarity.settle({
        cell, trial, preparationHash, preparationReceiptBytes: preparation.receiptBytes,
        preparedFiles: new Map(preparation.files.map(file => [file.path, file.bytes])),
        shards: returns, save,
      });
      return result.outcome === "completed";
    };
  },
  runtimeModules: [
    () => import("@idhazh/content-similarity-judge/preparation"),
    () => import("../../../../services/content-similarity-judge/scripts/serve-similarity-judge-api"),
  ],
};
