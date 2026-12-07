/** Admit the downloaded preparation before a shard can acquire its pinned weights. */
import { readPreparedPairs } from "@idhazh/content-similarity-judge/prepared";
import { readPreparedCanaryShard } from "@idhazh/model-guardrails/prepared-files";
import { councilShardSlots } from "@idhazh/serve-pipeline-apis/council-files";
import type { CouncilCell } from "@idhazh/common-contracts";
import { importReadyPreparation } from "./council-preparation-files";
import { loadCouncilCell } from "./load-council-cell";

export const verifyEventFile = (cell: CouncilCell) => {
  const { bundle, event } = councilShardSlots(cell, false);
  return `${bundle}/${event}`;
};

export async function verifyCouncilWork(input: {
  root: string; admitted: Awaited<ReturnType<typeof loadCouncilCell>>; signal: AbortSignal;
}) {
  const { root, admitted: { cell, judge, worker, selection }, signal } = input;
  const trial = judge.status === "paused";
  const proof = await importReadyPreparation({ root, cell, trial, selection, signal });
  if (worker === "guardrails-api") await readPreparedCanaryShard(root, cell, trial, proof.sha256);
  if (worker === "similarity-api") await readPreparedPairs(root, cell, trial, proof.sha256);
  signal.throwIfAborted();
  return judge.model === null ? {} : { models_file: judge.model.models_file };
}
