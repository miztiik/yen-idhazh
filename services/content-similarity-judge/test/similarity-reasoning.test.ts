/** Does the judge's `reasoning` setting decide what the production shard and the offline plain path may run? */
import { describe, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { councilHostUptimeMs, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { loadOfflineSimilarityRuntime } from "../src/capture-similarity-evaluation";
import { SimilarityStartupSchema } from "../src/declare-similarity-shard";
import { loadSimilarityConfig } from "../src/read-similarity-config";
import { ROOT, withScratch } from "./similarity-settlement-fixtures";

const JUDGE_FILE = "config/judges/content-similarity-judge.json";
const PLAIN_PRESET = "models/ornith-1.5-9b-q4km.json";
const readJson = async (path: string) => JSON.parse(await readFile(join(ROOT, path), "utf8"));

async function stageConfig(root: string) {
  const committed = await readJson(JUDGE_FILE);
  const pointer = await readJson("config/cluster-stories/settings.json");
  const app = await readJson("config/idhazh.json");
  for (const path of ["config/cluster-stories/settings.json", pointer.recipe_file, "config/judges/content-similarity-canaries.json",
    "config/idhazh.json", "config/llama-serving.json", `config/${committed.models_file}`, `config/${PLAIN_PRESET}`,
    `config/${app.prompt_files.compare_articles}`]) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), await readFile(join(ROOT, path)));
  }
  await writeFile(join(root, "config/llm_council.json"), '{"shards":1}');
  const writeJudge = (change: object) => writeFile(join(root, JUDGE_FILE), JSON.stringify({ ...committed, ...change }));
  return { committed, writeJudge };
}

describe("the production shard", () => {
  test("reads the committed setting as bounded and refuses one that is not", async () => {
    await withScratch(async root => {
      const { committed, writeJudge } = await stageConfig(root);
      const preset = await readFile(join(ROOT, "config", committed.models_file));
      const model = JSON.parse(preset.toString()).summarizer;
      const startup = SimilarityStartupSchema.parse({
        identity: { date: "2026-12-20", run_id: "2026-12-20-1", attempt: 1, git_sha: "a".repeat(40),
          judge_id: "content-similarity-judge", shard: 0, shards: 1, preparation_sha256: "b".repeat(64) },
        trial: false, deadline_uptime_ms: councilHostUptimeMs() + 60_000,
        model: { model_id: model.id, models_file: committed.models_file, preset_sha256: measureBytes(preset).sha256,
          weights_sha256: "c".repeat(64), server_overrides: committed.server_overrides },
      });
      await writeJudge({});
      expect((await loadSimilarityConfig(root, startup)).judge.reasoning).toEqual({ mode: "on", budget_tokens: 128 });
      for (const reasoning of [{ mode: "off" }, { mode: "on" }]) {
        await writeJudge({ reasoning });
        await expect(loadSimilarityConfig(root, startup)).rejects.toThrow("Similarity shard requires bounded reasoning");
      }
    });
  });
});

describe("the offline plain path", () => {
  test("sends thinking as the setting says, with no budget, and refuses on against a preset that cannot think", async () => {
    await withScratch(async root => {
      const { writeJudge } = await stageConfig(root);
      const configDir = join(root, "config");
      for (const [reasoning, thinks] of [[{ mode: "off" }, false], [{ mode: "on" }, true]] as const) {
        await writeJudge({ reasoning });
        const runtime = await loadOfflineSimilarityRuntime(configDir);
        const request = runtime.buildRequest("Left summary", "Right summary");
        expect(runtime.thinks).toBe(thinks);
        expect(request).toMatchObject({ chat_template_kwargs: { enable_thinking: thinks } });
        expect(request).not.toHaveProperty("reasoning_budget_tokens");
      }

      await writeJudge({ reasoning: { mode: "off" }, models_file: PLAIN_PRESET });
      expect((await loadOfflineSimilarityRuntime(configDir)).thinks).toBe(false);
      await writeJudge({ reasoning: { mode: "on" }, models_file: PLAIN_PRESET });
      await expect(loadOfflineSimilarityRuntime(configDir))
        .rejects.toThrow(/reasoning\.mode is "on", but config\/models\/ornith-1\.5-9b-q4km\.json declares no thinking_close/);
      await writeJudge({ models_file: PLAIN_PRESET });
      await expect(loadOfflineSimilarityRuntime(configDir)).rejects.toThrow(/^Similarity requires the selected thinking preset$/);
    });
  });
});
