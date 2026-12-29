/** Which settings and model ladder does the chat page read from its config files? */
import { z } from "zod";
import { ChatConfigSchema, type ChatPageSettings } from "./declare-chat-config";
import { ChatModelSchema, ModelStrategySchema, type LadderStep } from "./declare-chat-models";

/** `read` answers a file name under config/curious-chat/ with that file's parsed JSON. */
export function buildChatSettings(read: (file: string) => unknown): ChatPageSettings {
  const { browser } = ChatConfigSchema.parse(read("settings.json"));
  const strategy = read("model-strategy.json");
  const ladder = buildModelLadder(strategy, id => read(`models/${id}.json`));
  const crowded = ladder.find(step => Object.values(browser.budgets)
    .some(budget => budget.answer_tokens + (step.reasoning?.tokens ?? 0) >= budget.context_tokens));
  if (crowded) throw new Error(`models/${crowded.id}.json: reasoning.tokens leaves no room for a prompt`);
  return { ...browser, ladder, helpers: ModelStrategySchema.parse(strategy).helpers };
}

/** Automatic's models in order, then the models a reader can also choose. */
export function buildModelLadder(strategy: unknown, readModel: (id: string) => unknown): LadderStep[] {
  const { automatic, also_offered } = ModelStrategySchema.parse(strategy);
  const ladder = [...automatic, ...also_offered].map((id): LadderStep => {
    const parsed = ChatModelSchema.safeParse(readModel(id));
    if (!parsed.success) throw new Error(`models/${id}.json: ${z.prettifyError(parsed.error)}`);
    const { version, ...model } = parsed.data;
    const needs_shader_f16 = model.device === "webgpu" && /(?:f16|fp16)$/.test(model.dtype);
    return { ...model, id, automatic: automatic.includes(id), needs_shader_f16 };
  });
  if (!ladder.some(step => step.automatic && step.on_phones)) throw new Error("Automatic must offer phones a model");
  const renamed = ladder.find(step => ladder.some(other => other.repo === step.repo && other.name !== step.name));
  if (renamed) throw new Error(`models/${renamed.id}.json: builds of ${renamed.repo} must share one name`);
  return ladder;
}
