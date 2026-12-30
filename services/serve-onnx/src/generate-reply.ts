/** How does the loaded model write one reply, with its reasoning apart and the answer held to its schema? */
import { BaseStreamer, LogitsProcessorList, random } from "@huggingface/transformers";
import type { Tensor, TextStreamer } from "@huggingface/transformers";
import { StructuredOutputProcessor } from "@huggingface/transformers-structured-output";
import { ServingError } from "@idhazh/serve-model-completions/failures";
import { ReasoningCap } from "./cap-reasoning";
import type { GeneratedAnswer } from "./declare-engine-messages";
import type { CompletionRequest, RenderRequest } from "./declare-serving-contracts";
import { Utf8Guard } from "./guard-reply-utf8";
import type { LoadedModel } from "./load-model";

/** The values the chat template reads: the model file's, then thinking, then the request's own. */
export function templateValues(loaded: LoadedModel, request: Pick<RenderRequest, "chat_template_kwargs">) {
  const { model } = loaded;
  const thinking = model.reasoning !== undefined && (request.chat_template_kwargs?.enable_thinking ?? true);
  return {
    thinking,
    values: {
      ...model.chat_template_kwargs,
      ...(model.reasoning === undefined ? {} : { enable_thinking: thinking }),
      ...request.chat_template_kwargs,
    },
  };
}

class TokenClock extends BaseStreamer {
  private sawPrompt = false;
  first: number | null = null;
  last: number | null = null;

  put(_value: bigint[][]): void {
    if (!this.sawPrompt) {
      this.sawPrompt = true;
      return;
    }
    this.last = performance.now();
    this.first ??= this.last;
  }

  end(): void {}
}

type ResponseSchema = NonNullable<CompletionRequest["response_format"]>["json_schema"]["schema"];

function constraint(
  loaded: LoadedModel, schema: ResponseSchema, thinking: boolean, promptTokens: number,
): LogitsProcessorList {
  let processors: LogitsProcessorList;
  try {
    processors = new StructuredOutputProcessor(
      loaded.tokenizer, { type: "json_schema", json_schema: schema }, { enable_thinking: thinking });
  } catch {
    // A schema the grammar cannot compile is the caller's mistake.
    throw new ServingError("MODEL_REFUSED");
  }
  processors.push(new Utf8Guard({ promptTokens, partial: loaded.partialTokens }));
  return processors;
}

function findRun(tokens: readonly number[], run: readonly number[]): number {
  return tokens.findIndex((_, start) => run.every((token, offset) => tokens[start + offset] === token));
}

export async function generateReply(loaded: LoadedModel, request: CompletionRequest): Promise<GeneratedAnswer> {
  const { model, tokenizer, lm } = loaded;
  const { thinking, values } = templateValues(loaded, request);
  const options = { add_generation_prompt: true, ...values };
  const prompt = tokenizer.apply_chat_template(request.messages, { ...options, tokenize: false }) as string;
  const inputs = tokenizer.apply_chat_template(request.messages, { ...options, return_dict: true }) as {
    input_ids: Tensor; attention_mask: Tensor;
  };
  const promptTokens = inputs.input_ids.dims.at(-1)!;
  if (promptTokens >= model.context_tokens) throw new ServingError("CONTEXT_EXCEEDED");
  const maxNewTokens = Math.min(request.max_tokens, model.context_tokens - promptTokens);

  const processors = request.response_format
    ? constraint(loaded, request.response_format.json_schema.schema, thinking, promptTokens)
    : new LogitsProcessorList();
  const markers = thinking ? model.reasoning : undefined;
  const open = markers ? tokenizer.encode(markers.open, { add_special_tokens: false }) : [];
  const close = markers ? tokenizer.encode(markers.close, { add_special_tokens: false }) : [];
  const openedByPrompt = markers !== undefined && prompt.lastIndexOf(markers.open) > prompt.lastIndexOf(markers.close);
  if (markers) {
    processors.push(new ReasoningCap({
      promptTokens, budget: request.reasoning_budget_tokens ?? markers.tokens, open, close, openedByPrompt,
    }));
  }

  const clock = new TokenClock();
  if (request.seed !== undefined) random.seed(request.seed);
  const sampled = (request.temperature ?? 0) > 0;
  const started = performance.now();
  // The model repository's own sampling defaults are overridden, so only what the request names applies.
  const output = await lm.generate({
    ...inputs,
    max_new_tokens: maxNewTokens,
    do_sample: sampled,
    temperature: sampled ? request.temperature : 1,
    top_p: request.top_p ?? 1,
    top_k: request.top_k ?? 0,
    repetition_penalty: 1,
    no_repeat_ngram_size: 0,
    logits_processor: processors,
    // The library types this option as a streamer and also as its text streamer; any streamer works.
    streamer: clock as BaseStreamer as TextStreamer,
  }) as Tensor;
  const ids = (output.tolist() as bigint[][])[0]!.slice(promptTokens).map(Number);

  const reply = tokenizer.decode(ids, { skip_special_tokens: false });
  const parsed = tokenizer.response_template
    ? tokenizer.parse_response(reply, { prefix: prompt }) as { content?: string; reasoning_content?: string }
    : { content: tokenizer.decode(ids, { skip_special_tokens: true }) };
  const ends = [lm.generation_config?.eos_token_id, tokenizer.eos_token_id].flat()
    .filter((token): token is number => typeof token === "number");
  const closedAt = markers ? findRun(ids, close) : -1;
  const reasoned = markers !== undefined && (openedByPrompt || findRun(ids, open) >= 0);
  const first = clock.first ?? started;
  return {
    type: "generated",
    content: parsed.content ?? "",
    reasoning_content: parsed.reasoning_content ?? null,
    finish_reason: ends.includes(ids.at(-1)!) || ids.length < maxNewTokens ? "stop" : "length",
    prompt_tokens: promptTokens,
    completion_tokens: ids.length,
    reasoning_tokens: !reasoned ? 0 : closedAt >= 0 ? closedAt + close.length : ids.length,
    prompt_ms: first - started,
    predicted_ms: (clock.last ?? first) - first,
  };
}
