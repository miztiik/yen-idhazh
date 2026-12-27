/** Do the tools that call a model hold their settings, and the files those settings name? */
import { parseFaithfulnessSettings } from "@idhazh/common-contracts/faithfulness/settings";
import { join } from "node:path";
import { loadSettings, readHeadlineCatalog } from "../../../article-illustrator/load-settings";
import { prepareHeadlineTrial } from "../../../article-illustrator/prepare-headline-trial";
import { loadTaskPlan, loadTestSettings } from "../../../small-model-tests/src/load-test-run";
import { TaskNameSchema } from "../../../small-model-tests/src/declare-test-contracts";
import { loadUnievalCallerSettings } from "../../../summary-eval/src/contracts/unieval-wire.schema";
import { loadWorkflowSettings } from "../../../summary-eval/src/contracts/workflow-settings.schema";
import { loadAnalysisSettings } from "../../../summary-generator-caller/load-analysis-config";
import { loadGeneratorConfig } from "../../../../services/summary-generator/src/config/load-generator-config";
import type { ConfigCheck } from "../declare-config-check";

export const modelCallerCheck: ConfigCheck = {
  name: "model caller settings",
  files: () => [
    "summary-generator/api.json", "summary-generator/workflow.json", "summary-evals/api.json",
    "summary-evals/unieval-evaluator/settings.json", "summary-evals/workflow.json",
    "summary-evals/faithfulness-scorer.json", "small-model-tests.json", "article-illustrator/settings.json",
    "article-illustrator/prompts/headlines.json", "article-illustrator/prompts/line-art.txt",
    "article-illustrator/prompts/policy-cartoon.txt", "article-illustrator/prompts/stick-figure.txt",
  ],
  async run(tree) {
    loadGeneratorConfig(tree.configRoot);
    loadAnalysisSettings(tree.configRoot);
    loadUnievalCallerSettings(tree.root);
    loadWorkflowSettings(tree.root);
    parseFaithfulnessSettings(await tree.json("summary-evals/faithfulness-scorer.json"));
    const tests = await loadTestSettings(tree.root);
    for (const task of TaskNameSchema.options) await loadTaskPlan(tree.root, tests, task);
    const illustrator = await loadSettings(join(tree.configRoot, "article-illustrator"));
    prepareHeadlineTrial(await readHeadlineCatalog(illustrator), illustrator);
  },
};
