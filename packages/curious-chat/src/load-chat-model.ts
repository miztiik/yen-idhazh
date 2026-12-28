/** How is one ladder step loaded in this JavaScript realm, and how does it answer a prompt? */
import { cutRepetition } from "./cut-repetition";
import type { LadderStep } from "./declare-chat-config";
import type { ExportedTurn } from "./declare-chat-export";
import { promptOpensReasoning, readAnswer } from "./read-answer";

type Transformers = typeof import("@huggingface/transformers");
export type ModelRuntimeEnv = Transformers["env"];

/** A ladder step, or the same weights run by native ONNX Runtime on the CPU of a machine with no browser. */
export type RunnableStep = Omit<LadderStep, "device"> & { device: LadderStep["device"] | "cpu" };

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export interface ChatReply {
  prompt: string;
  answer: string;
  timings: ExportedTurn["timings"];
}
export interface ReplyOptions {
  maxNewTokens: number;
  /** The answer so far, its reasoning left out. */
  onText?: (answer: string) => void;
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
  /** The model file's own output limit; without one, the chat settings' limits apply. */
  maxOutputTokens: number | undefined;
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
  step: RunnableStep, prepare: (env: ModelRuntimeEnv) => void,
): Promise<LoadedChatModel> {
  const { AutoModelForCausalLM, AutoTokenizer, InterruptableStoppingCriteria, TextStreamer, env } =
    await import("@huggingface/transformers");
  prepare(env);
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

  const template = { ...step.chat_template_kwargs, chat_template, add_generation_prompt: true };
  const suffixed = (messages: ChatMessage[]) => appendSystemSuffix(messages, step.system_suffix);
  const encode = (messages: ChatMessage[]) => tokenizer.apply_chat_template(
    suffixed(messages), { ...template, return_dict: true }) as { input_ids: { dims: number[] } };
  const countTokens = (messages: ChatMessage[]) => encode(messages).input_ids.dims.at(-1) ?? 0;

  async function reply(
    messages: ChatMessage[], { maxNewTokens, onText, signal }: ReplyOptions,
  ): Promise<ChatReply> {
    const prompt = tokenizer.apply_chat_template(suffixed(messages), { ...template, tokenize: false }) as string;
    const inputs = encode(messages);
    const opened = promptOpensReasoning(prompt);
    let written = "";
    let answer = "";
    let decoded = 0;
    let firstTokenAt: number | null = null;
    let firstWordAt: number | null = null;
    const stopping = new InterruptableStoppingCriteria();
    const readReply = () => {
      const read = readAnswer(written, opened);
      return { read, cut: cutRepetition(read) };
    };
    const streamer = new TextStreamer(tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: text => {
        written += text;
        const { read, cut } = readReply();
        // A reply repeating itself would only go on doing it.
        if (cut !== null) stopping.interrupt();
        const next = cut ?? read;
        if (next === answer) return;
        answer = next;
        if (answer) firstWordAt ??= performance.now();
        onText?.(answer);
      },
      token_callback_function: tokens => {
        firstTokenAt ??= performance.now();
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
    const firstTokenMs = firstTokenAt === null ? null : firstTokenAt - started;
    const prefill = inputs.input_ids.dims.at(-1) ?? 0;
    const decodeSeconds = firstTokenAt === null ? 0 : (ended - firstTokenAt) / 1000;
    const { read, cut } = readReply();
    return {
      prompt,
      answer: cut ?? read,
      timings: {
        first_word_ms: firstWordAt === null ? null : Math.round(firstWordAt - started),
        prefill_tokens: prefill,
        prefill_tps: firstTokenMs ? round(prefill / (firstTokenMs / 1000)) : null,
        decode_tokens: decoded,
        decode_tps: decoded > 1 && decodeSeconds > 0 ? round((decoded - 1) / decodeSeconds) : null,
      },
    };
  }

  if (step.device === "webgpu") await reply([{ role: "user", content: "Say hello." }], { maxNewTokens: 4 });
  return { revision: commit, maxOutputTokens: step.max_output_tokens, reply, countTokens };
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
