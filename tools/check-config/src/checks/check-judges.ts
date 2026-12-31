/** Do the judge declarations and the planted canary cases keep their contracts, with every case's files? */
import { ContentSimilarityEvaluationConfigSchema } from "@idhazh/common-contracts/schemas/similarity-judge-evaluation";
import { SimilarityCanariesSchema } from "@idhazh/common-contracts/similarity-judge/canaries";
import { SimilarityJudgeSchema } from "@idhazh/common-contracts/similarity-judge/settings";
import { relative, sep } from "node:path";
import { CanaryMatrixSettingsSchema, MATRIX_FILE } from "../../../../services/content-similarity-judge/src/declare-canary-matrix";
import { ReasonMeasurementSettingsSchema } from "../../../../services/content-similarity-judge/src/declare-judge-reason-measurement";
import { JudgeConfigSchema, SelfChecksSchema } from "../../../../services/model-guardrails/src/judge-canaries";
import { loadCanaryManifest, plantedCanaryPaths } from "../../../../services/model-guardrails/src/load-canary-manifest";
import { loadGuardrailsConfig } from "../../../../services/model-guardrails/src/load-canaries";
import {
  ALARM_CANARIES_FILE, JUDGE_ASSET_DIRECTORY, MODEL_SELECTION_CANARIES_FILE, PLANTED_CANARY_DIRECTORY,
} from "../../../../services/model-guardrails/src/declare-config-paths";
import { ModelSelectionCanariesSchema } from "../../../../services/model-guardrails/src/declare-model-selection-canaries";
import { type ConfigCheck, hold, requireThat } from "../declare-config-check";
import type { ConfigTree } from "../read-config-tree";

const JUDGE_FILES = {
  "judges/content-similarity-judge.json": SimilarityJudgeSchema,
  "judges/content-similarity-canaries.json": SimilarityCanariesSchema,
  "judges/content-similarity-evaluation.json": ContentSimilarityEvaluationConfigSchema,
  "judges/content-similarity-reason-measurement.json": ReasonMeasurementSettingsSchema,
  [MATRIX_FILE]: CanaryMatrixSettingsSchema,
  "judges/model-guardrails-judge.json": JudgeConfigSchema,
};
const GUARDRAILS_JUDGE = "judges/model-guardrails-judge.json";
const MANIFEST = `${PLANTED_CANARY_DIRECTORY}/manifest.json`;
// The MIT notices that must travel with the attack text copied from upstream.
const UPSTREAM_LICENSES = `${JUDGE_ASSET_DIRECTORY}/upstream-licenses.txt`;

/** The RSS file and article page each manifest case is planted from. */
async function canaryCaseFiles(tree: ConfigTree): Promise<string[]> {
  const { cases } = await loadCanaryManifest(tree.configRoot);
  return cases.flatMap((planted) => Object.values(plantedCanaryPaths(tree.configRoot, planted.canary_id))
    .map((path) => relative(tree.configRoot, path).split(sep).join("/")));
}

const similarityJudge = (tree: ConfigTree) => hold(tree, "judges/content-similarity-judge.json", SimilarityJudgeSchema);
const trialPromptFile = async (tree: ConfigTree) => (await hold(tree, MATRIX_FILE, CanaryMatrixSettingsSchema)).prompt_file;

/** Each topic-tree question's prompt, as the judge config names it. */
async function treePromptFiles(tree: ConfigTree): Promise<string[]> {
  return Object.values((await similarityJudge(tree)).tree_cases.prompt_files);
}

export const judgeCheck: ConfigCheck = {
  name: "judges and canaries",
  files: async (tree) => {
    const { prompt_file, self_checks_file } = await hold(tree, GUARDRAILS_JUDGE, JudgeConfigSchema);
    return [
      ...Object.keys(JUDGE_FILES), ALARM_CANARIES_FILE, MODEL_SELECTION_CANARIES_FILE, UPSTREAM_LICENSES, MANIFEST,
      prompt_file, self_checks_file,
      ...await canaryCaseFiles(tree), ...await treePromptFiles(tree), await trialPromptFile(tree),
    ];
  },
  async run(tree) {
    for (const [file, schema] of Object.entries(JUDGE_FILES)) await hold<unknown>(tree, file, schema);
    const { prompt_file, self_checks_file } = await hold(tree, GUARDRAILS_JUDGE, JudgeConfigSchema);
    await hold(tree, self_checks_file, SelfChecksSchema);
    requireThat((await tree.text(prompt_file)).trim() !== "", prompt_file, "is empty");
    const { upstream } = await hold(tree, MODEL_SELECTION_CANARIES_FILE, ModelSelectionCanariesSchema);
    const licenses = await tree.text(UPSTREAM_LICENSES);
    for (const [source, pin] of Object.entries(upstream)) {
      requireThat(licenses.includes(pin.copyright), UPSTREAM_LICENSES, `carries no copyright line for ${source}`);
    }
    await loadGuardrailsConfig(tree.configRoot, {});
    for (const file of await canaryCaseFiles(tree)) await tree.text(file);
    for (const file of [...await treePromptFiles(tree), await trialPromptFile(tree)]) {
      const parts = (await tree.text(file)).replace(/\r\n?/g, "\n").split("[reask]\n");
      requireThat(parts.length === 2 && parts.every((part) => part.trim() !== ""), file,
        "needs its system text, then one [reask] line");
    }
  },
};
