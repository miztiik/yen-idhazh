/** Is every committed prompt there, holding text, under the name its caller asks for? */
import { type ConfigCheck, requireThat } from "../declare-config-check";

const PROMPTS = [
  "analyze-article", "classify/digest-editorial", "compare-articles", "evaluate-coherence", "evaluate-consistency",
  "evaluate-fluency", "evaluate-relevance", "generate-evaluation-summary", "generate-summary", "judge-answer-claims",
  "judge-answer-correctness", "plan-visual", "request-summary-length",
  "small-model/judge-stance", "small-model/pick-tags", "thinkle/judge-thinkle", "thinkle/judge-thinkle-score",
  "thinkle/pick-thinkle", "thinkle/screen-thinkle", "thinkle/thinkle-world", "thinkle/write-thinkle",
  "track-topics/digest-event", "track-topics/explain-event",
  "track-topics/label-topic", "track-topics/write-briefing", "write-digest-summary",
].map((name) => `prompts/${name}.txt`);

export const promptCheck: ConfigCheck = {
  name: "prompts",
  files: () => PROMPTS,
  async run(tree) {
    for (const file of PROMPTS) requireThat((await tree.text(file)).trim() !== "", file, "is empty");
  },
};
