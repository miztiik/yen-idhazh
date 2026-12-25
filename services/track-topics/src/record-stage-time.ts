/** How does a map keep one time per stage when a stage runs again? */
import type { StageTime } from "./declare-topic-contracts";

export const recordStage = (stages: readonly StageTime[], time: StageTime) =>
  [...stages.filter(stage => stage.stage !== time.stage), time];
