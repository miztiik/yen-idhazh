/** Which judges has the council compiled, and which worker runs each one? */
import type { CouncilJudge } from "./declare-council-judge";
import { contentSimilarityJudge } from "./run-content-similarity-judge";
import { modelGuardrailsJudge } from "./run-model-guardrails-judge";

export const COUNCIL_JUDGES = [modelGuardrailsJudge, contentSimilarityJudge] as const;
export type CouncilWorker = (typeof COUNCIL_JUDGES)[number]["worker"];

export function councilJudge(worker: CouncilWorker): CouncilJudge<CouncilWorker> {
  const judge = COUNCIL_JUDGES.find(entry => entry.worker === worker);
  if (judge === undefined) throw new Error("Council worker is not compiled");
  return judge;
}
