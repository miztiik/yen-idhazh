/** What does one model answer for one task's articles, and how fast? */
import { requestCompletion } from "@idhazh/serve-small-model/client";
import { ServingError } from "@idhazh/serve-small-model/contracts";
import { measureEngineSpeed } from "@idhazh/serve-small-model/engine-speed";
import { startSmallModelServer } from "@idhazh/serve-small-model/server";
import { loadModelPreset, loadServingSettings } from "@idhazh/serve-small-model/settings";
import { ModelResultSchema } from "./declare-test-contracts";
import type { Answer, ModelResult, TestSettings } from "./declare-test-contracts";
import type { Article } from "./load-test-run";
import { buildRequest, readAnswer } from "./plan-task";
import type { TaskPlan } from "./plan-task";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 2_000);

async function answer(origin: string, plan: TaskPlan, model: string, article: Article, signal: AbortSignal): Promise<Answer> {
  const started = performance.now();
  const base = {
    article_id: article.id, source: article.source, title: article.title,
    input_chars: article.title.length + article.text.length,
  };
  try {
    const reply = await requestCompletion(origin, buildRequest(plan, model, article), signal);
    const content = reply.choices[0].message.content;
    return {
      ...base, reply: content, answer: readAnswer(plan, content), wall_ms: performance.now() - started,
      finish_reason: reply.choices[0].finish_reason, usage: reply.usage, timings: reply.timings, error: null,
    };
  } catch (error) {
    return {
      ...base, reply: null, answer: null, wall_ms: performance.now() - started, finish_reason: null,
      usage: null, timings: null, error: error instanceof ServingError ? error.code : message(error),
    };
  }
}

/** One model's failure is recorded and the other models still run. */
export async function runModel(input: {
  root: string; home: string; preset: string; plan: TaskPlan; articles: Article[];
  settings: TestSettings; signal: AbortSignal;
}): Promise<ModelResult> {
  const { root, home, preset, plan, articles, settings, signal } = input;
  const result: ModelResult = {
    preset, readiness: null, engine_speed: null, peak_memory_bytes: null, error: null, answers: [],
  };
  try {
    const model = await loadModelPreset(root, preset);
    const server = await startSmallModelServer({ root, preset, home, signal });
    try {
      result.readiness = server.readiness;
      for (const article of articles) {
        result.answers.push(await answer(server.origin, plan, model.id, article, signal));
      }
      result.peak_memory_bytes = await server.peakMemoryBytes();
    } finally {
      await server.stop();
    }
    const benchmark = settings.engine_benchmark;
    if (benchmark !== null) {
      const serving = await loadServingSettings(root);
      result.engine_speed = await measureEngineSpeed({
        model, home, prefillTokens: benchmark.prefill_tokens, decodeTokens: benchmark.decode_tokens,
        signal: AbortSignal.any([signal, AbortSignal.timeout(serving.request_timeout_seconds * 1000)]),
      });
    }
  } catch (error) {
    result.error = message(error);
  }
  return ModelResultSchema.parse(result);
}
