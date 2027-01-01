/** How is one ladder step loaded in this JavaScript realm, and how does it answer a prompt? */
import { cutRepetition } from "./cut-repetition";
import type { LadderStep } from "./declare-chat-config";
import type { ExportedTurn } from "./declare-chat-export";
import { findQuantile } from "./find-quantile";
import { promptOpensReasoning, splitReply, THINK_TAGS } from "./split-reply";

type Transformers = typeof import("@huggingface/transformers");
export type ModelRuntimeEnv = Transformers["env"];

/** A ladder step, or the same weights run by native ONNX Runtime on the CPU of a machine with no browser. */
export type RunnableStep = Omit<LadderStep, "device"> & { device: LadderStep["device"] | "cpu" };

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export interface ChatReply {
  prompt: string;
  answer: string;
  /** What the model reasoned before its answer; null when it wrote no reasoning. */
  reasoning: string | null;
  timings: ExportedTurn["timings"];
}
export interface ReplyOptions {
  maxNewTokens: number;
  /** Lets a model that can reason do so before it answers. */
  think?: boolean;
  /** Words the reply starts with, which the model continues; only for a reply that does not reason. */
  prefill?: string;
  /** The answer so far, its reasoning left out, and that reasoning. */
  onText?: (answer: string, reasoning: string | null) => void;
  /**
   * Stops after the token being written; the reply holds the words written until then. It is
   * checked between tokens, so a signal raised by a message is heard only where writing a token
   * yields to the event loop: the GPU does, the CPU does not.
   */
  signal?: AbortSignal;
}
export interface LoadedChatModel {
  /** The commit whose files were downloaded; null when the model host did not name it. */
  revision: string | null;
  /** Extra tokens a reply needs to reason before it answers; 0 for a model that cannot. */
  reasoningTokens: number;
  reply(messages: ChatMessage[], options: ReplyOptions): Promise<ChatReply>;
  /** Tokens the model reads for these messages, its chat template included. */
  countTokens(messages: ChatMessage[]): number;
}

/**
 * `prepare` sets the library's settings before anything is read, and `device` of the step
 * decides where it runs. A GPU step ends with one short reply, so most of its GPU programs
 * are compiled before the reader's first question.
 */
export async function loadChatModel(
  step: RunnableStep, prepare: (env: ModelRuntimeEnv) => void | Promise<void>,
): Promise<LoadedChatModel> {
  const { AutoModelForCausalLM, AutoTokenizer, InterruptableStoppingCriteria, TextStreamer, env } =
    await import("@huggingface/transformers");
  await prepare(env);
  const repoUrl = env.remoteHost
    + env.remotePathTemplate.replaceAll("{model}", step.repo).replaceAll("{revision}", "main");
  // The model host names the commit on the files it serves itself, not on the large ones its CDN serves.
  let commit: string | null = null;
  const fetchFile = env.fetch;
  env.fetch = async (input, init) => {
    const response = await fetchFile(input, init);
    if (String(input).startsWith(repoUrl)) commit ??= response.headers.get("x-repo-commit");
    return response;
  };

  // The text-only class reads no vision or audio weights.
  const tokenizer = await AutoTokenizer.from_pretrained(step.repo);
  const model = await AutoModelForCausalLM.from_pretrained(step.repo, {
    device: step.device,
    dtype: step.dtype,
    use_external_data_format: step.external_data,
  });
  // Some tokenizers, Gemma 4's among them, keep the chat template in a file of its own.
  const chat_template: string | null = tokenizer.chat_template
    ? null
    : await readKeptText(env, `${repoUrl}chat_template.jinja`);
  commit ??= await readKeptHeader(env, `${repoUrl}config.json`, "x-repo-commit");

  // Some models mark their reasoning with special tokens, so special tokens are decoded and every one the
  // markers do not use is dropped.
  const markers = step.reasoning ?? THINK_TAGS;
  const dropped = new Set(tokenizer.all_special_tokens
    .filter(token => !markers.open.includes(token) && !markers.close.includes(token)));
  // A model that can reason is told whether to on every call, so a short one, such as the search query, does not.
  const templated = (think: boolean) => ({
    ...step.chat_template_kwargs, ...(step.reasoning ? { enable_thinking: think } : {}),
    chat_template, add_generation_prompt: true,
  });
  const suffixed = (messages: ChatMessage[]) => appendSystemSuffix(messages, step.system_suffix);
  const encode = (messages: ChatMessage[], think: boolean) => tokenizer.apply_chat_template(
    suffixed(messages), { ...templated(think), return_dict: true }) as { input_ids: { dims: number[] } };
  // Counted with reasoning on, the longer prompt.
  const countTokens = (messages: ChatMessage[]) => encode(messages, true).input_ids.dims.at(-1) ?? 0;

  async function reply(
    messages: ChatMessage[], { maxNewTokens, think = false, prefill = "", onText, signal }: ReplyOptions,
  ): Promise<ChatReply> {
    const prompt = `${tokenizer.apply_chat_template(
      suffixed(messages), { ...templated(think), tokenize: false }) as string}${prefill}`;
    const inputs = prefill
      ? tokenizer(prompt, { add_special_tokens: false }) as { input_ids: { dims: number[] } }
      : encode(messages, think);
    const opened = promptOpensReasoning(prompt, markers);
    let written = prefill;
    let answer = "";
    let thought: string | null = null;
    let decoded = 0;
    const tokenAt: number[] = [];
    let firstWordAt: number | null = null;
    const stopping = new InterruptableStoppingCriteria();
    const split = () => {
      const { reasoning, answer: read } = splitReply(written, opened, markers);
      return { reasoning, read, cut: cutRepetition(read) };
    };
    const streamer = new TextStreamer(tokenizer, {
      skip_prompt: true,
      skip_special_tokens: false,
      callback_function: text => {
        if (dropped.has(text)) return;
        written += text;
        const { reasoning, read, cut } = split();
        // A reply repeating itself would only go on doing it.
        if (cut !== null) stopping.interrupt();
        const next = cut ?? read;
        if (next === answer && reasoning === thought) return;
        answer = next;
        thought = reasoning;
        if (answer) firstWordAt ??= performance.now();
        onText?.(answer, thought);
      },
      token_callback_function: tokens => {
        tokenAt.push(performance.now());
        decoded += tokens.length;
      },
    });
    const stop = () => stopping.interrupt();
    signal?.addEventListener("abort", stop, { once: true });
    const started = performance.now();
    try {
      // The criterion is read after each token, so a stop given already writes nothing.
      if (!signal?.aborted) {
        const { repetition_penalty } = step;
        await model.generate({
          ...inputs, max_new_tokens: maxNewTokens, do_sample: false, streamer, stopping_criteria: stopping,
          ...(repetition_penalty === undefined ? {} : { repetition_penalty }),
        });
      }
    } finally {
      signal?.removeEventListener("abort", stop);
    }
    const ended = performance.now();
    const firstTokenAt = tokenAt[0] ?? null;
    const firstTokenMs = firstTokenAt === null ? null : firstTokenAt - started;
    const prompt_tokens = inputs.input_ids.dims.at(-1) ?? 0;
    const decodeSeconds = firstTokenAt === null ? 0 : (ended - firstTokenAt) / 1000;
    const { reasoning, read, cut } = split();
    return {
      prompt,
      answer: cut ?? read,
      reasoning,
      timings: {
        first_word_ms: firstWordAt === null ? null : Math.round(firstWordAt - started),
        prefill_tokens: prompt_tokens,
        prefill_tps: firstTokenMs ? round(prompt_tokens / (firstTokenMs / 1000)) : null,
        decode_tokens: decoded,
        decode_tps: decoded > 1 && decodeSeconds > 0 ? round((decoded - 1) / decodeSeconds) : null,
        token_gap_ms: readTokenGaps(tokenAt),
      },
    };
  }

  if (step.device === "webgpu") await reply([{ role: "user", content: "Say hello." }], { maxNewTokens: 4 });
  return { revision: commit, reasoningTokens: step.reasoning?.tokens ?? 0, reply, countTokens };
}

/** The gaps between tokens: a stall shows in the p95 and longest gap, which the speed averages away. */
export function readTokenGaps(at: readonly number[]): ChatReply["timings"]["token_gap_ms"] {
  const gaps = at.slice(1).map((time, index) => Math.round(time - at[index]!));
  if (gaps.length === 0) return null;
  return { p50: findQuantile(gaps, 0.5)!, p95: findQuantile(gaps, 0.95)!, max: Math.max(...gaps) };
}

/** The system message with a model's own switch at its end. */
export function appendSystemSuffix(messages: ChatMessage[], suffix: string | undefined): ChatMessage[] {
  if (suffix === undefined) return messages;
  return messages.map(message => (message.role === "system"
    ? { ...message, content: `${message.content}\n${suffix}` }
    : message));
}

const round = (value: number) => Math.round(value * 10) / 10;

/** The library keeps files in this cache under their URL, so a second visit reads them without a request. */
async function openKept(env: ModelRuntimeEnv): Promise<Cache | null> {
  if (!env.useBrowserCache || typeof caches === "undefined") return null;
  return caches.open(env.cacheKey).catch(() => null);
}

async function readKeptHeader(env: ModelRuntimeEnv, url: string, header: string): Promise<string | null> {
  const held = await (await openKept(env))?.match(url);
  return held?.headers.get(header) ?? null;
}

async function readKeptText(env: ModelRuntimeEnv, url: string): Promise<string> {
  const cache = await openKept(env);
  const held = await cache?.match(url);
  if (held) return held.text();
  const response: Response = await env.fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  await cache?.put(url, response.clone()).catch(() => {});
  return response.text();
}
