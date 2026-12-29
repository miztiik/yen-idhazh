/** Which of the chat's own rules run in the Curiosity docs pages? */
import { classifyQuestion } from "../src/classify-question";
import { listModelChoices } from "../src/list-model-choices";
import { readDateWords, resolveTimeWindow } from "../src/parse-time-window";
import { planModelLadder, targetStep } from "../src/plan-model-ladder";
import { rankCandidates } from "../src/rank-candidates";
import { faithfulness, harmonicMean } from "../src/score-rag-turn";
import { planStories, selectStories } from "../src/select-stories";
import { showAnswer } from "../src/show-answer";
import { splitWords } from "../src/split-words";
import { judgeClaim } from "./judge-claim";

(globalThis as Record<string, unknown>).curiosityRules = {
  classifyQuestion, faithfulness, harmonicMean, judgeClaim, listModelChoices, planModelLadder, planStories,
  rankCandidates, readDateWords, resolveTimeWindow, selectStories, showAnswer, splitWords, targetStep,
};
