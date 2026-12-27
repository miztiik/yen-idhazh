/** What does one shard need to answer its tree cases, and where do its answers go? */
import { TreeJudgeTaskSchema, type TreeJudgeTask } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { councilDestination } from "@idhazh/serve-pipeline-apis/council-files";
import type { SimilarityStartup } from "./declare-similarity-shard";
import { SimilarityTreeResultSchema } from "./declare-similarity-shard";
import {
  judgeTreeCases, readCaseSubjects, readTreePrompt, treeShardWriter, type TreePrompt, type TreeTransport,
} from "./judge-tree-cases";
import type { readPreparedPairs } from "./read-prepared-pairs";
import type { loadSimilarityConfig } from "./read-similarity-config";

export async function openTreeShard(input: {
  root: string; startup: SimilarityStartup; prep: Awaited<ReturnType<typeof readPreparedPairs>>;
  config: Awaited<ReturnType<typeof loadSimilarityConfig>>; transport: TreeTransport;
  deadlineMs: number;
}) {
  const { root, startup, prep, config } = input;
  const { identity } = startup;
  const cases = prep.treeCases;
  if (cases.length === 0) {
    return async (_remainingMs: number | undefined, _signal: AbortSignal) => SimilarityTreeResultSchema.parse({
      ...identity, outcome: "nothing_to_do", model_calls: 0, tokens_in: 0, tokens_out: 0, model_seconds: 0, tree_file: null,
    });
  }
  const path = `${prep.invocation}/${prep.slots.tree_verdict}`;
  let loaded;
  try {
    await councilDestination(root, path);
    loaded = {
      prompts: Object.fromEntries(await Promise.all(TreeJudgeTaskSchema.options.map(async task =>
        [task, await readTreePrompt(root, config.judge.tree_cases.prompt_files[task])] as const,
      ))) as Record<TreeJudgeTask, TreePrompt>,
      subjects: await readCaseSubjects(root, cases, config.plantedTreeCases),
    };
  } catch (error) {
    // The shard still judges its pairs; only its tree request fails.
    writeEventLine({ event: "tree_cases_not_opened", error: error instanceof Error ? error.name : "unknown" });
    return async (_remainingMs: number | undefined, _signal: AbortSignal): Promise<never> => {
      throw new Error("The shard's tree cases could not be read");
    };
  }
  const { prompts, subjects } = loaded;

  return async function judge(remainingMs: number | undefined, signal: AbortSignal) {
    const deadline = remainingMs === undefined
      ? input.deadlineMs : Math.min(input.deadlineMs, performance.now() + remainingMs);
    const writer = treeShardWriter({ root, path, signal, identity, judge_model: config.model.id });
    const result = await judgeTreeCases({
      config, cases, prompts, subjects, transport: input.transport, deadline, signal, save: writer.save,
    });
    await writer.save(result.readings);
    return SimilarityTreeResultSchema.parse({
      ...identity, outcome: result.outcome, model_calls: result.model_calls, tokens_in: result.tokens_in,
      tokens_out: result.tokens_out, model_seconds: result.model_seconds, tree_file: writer.proof(),
    });
  };
}
