/** How is the library driven to load one model and answer one completion request? */
import { z } from "zod";
import { read } from "./bind-litert-library";
import type { Handle, LiteRtLm } from "./bind-litert-library";
import type { CompletionRequest } from "./declare-serving-contracts";
import type { GeneratedAnswer } from "./declare-engine-messages";

// Values of the C API's enums.
const LOG_ERROR = 4;
const SAMPLER_TOP_P = 2;
const CONSTRAINT_JSON_SCHEMA = 2;
const PROVIDER_LL_GUIDANCE = 1;

const Response = z.object({
  content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }))]).optional(),
  finish_reason: z.string().optional(),
});

export function loadEngine(library: LiteRtLm, model: { weights: string; context_tokens: number; cpu_threads: number }): Handle {
  library.setMinLogLevel(LOG_ERROR);
  const settings = read(library.createEngineSettings, model.weights, "cpu", null, null);
  try {
    library.setThreads(settings, model.cpu_threads);
    library.setMaxTokens(settings, model.context_tokens);
    // The runtime's own server turns these on: ring buffers save memory, the benchmark times each reply.
    library.setRingBuffers(settings, true);
    library.enableBenchmark(settings);
    return read(library.createEngine, settings);
  } finally {
    library.deleteEngineSettings(settings);
  }
}

export function generateReply(library: LiteRtLm, engine: Handle, request: CompletionRequest): GeneratedAnswer {
  const started = performance.now();
  const releases: (() => void)[] = [];
  const own = (handle: Handle, release: (handle: Handle) => void) => {
    releases.push(() => release(handle));
    return handle;
  };
  try {
    const session = own(read(library.createSessionConfig), library.deleteSessionConfig);
    const { temperature, top_p, top_k, seed } = request;
    // Unset controls take the runtime server's defaults; with none set the runtime picks the likeliest token.
    if ([temperature, top_p, top_k, seed].some(value => value !== undefined)) {
      const sampler = own(read(library.createSampler, SAMPLER_TOP_P), library.deleteSampler);
      library.setTopK(sampler, top_k ?? 1);
      library.setTopP(sampler, top_p ?? 0.95);
      library.setTemperature(sampler, temperature ?? 1);
      library.setSeed(sampler, seed ?? 0);
      library.setSessionSampler(session, sampler);
    }
    // Thinking stays off: thinking tokens carry no text, so the timings would charge them to prefill.
    const thinking = own(read(library.createThinking), library.deleteThinking);
    library.enableThinking(thinking, false);
    library.setThinkingBudget(thinking, 0);

    const config = own(read(library.createConversationConfig), library.deleteConversationConfig);
    library.setConversationSession(config, session);
    library.setConversationThinking(config, thinking);
    const history = request.messages.slice(0, -1);
    if (history.length > 0) library.setHistory(config, JSON.stringify(history));
    library.setConstrainedDecoding(config, true);
    const schema = request.response_format?.json_schema.schema;
    if (schema !== undefined) library.setConstraintProvider(config, PROVIDER_LL_GUIDANCE);
    const conversation = own(read(library.createConversation, engine, config), library.deleteConversation);

    const options = own(read(library.createSendOptions), library.deleteSendOptions);
    library.setMaxOutputTokens(options, request.max_tokens);
    if (schema !== undefined) library.setConstraint(options, CONSTRAINT_JSON_SCHEMA, JSON.stringify(schema));
    const message = JSON.stringify(request.messages.at(-1));
    const response = own(read(library.sendMessage, conversation, message, "{}", options), library.deleteResponse);
    const reply = Response.parse(JSON.parse(read<string>(library.readResponse, response)));
    const elapsed_ms = performance.now() - started;

    const info = own(read(library.getBenchmark, conversation), library.deleteBenchmark);
    const lastTurn = (turns: typeof library.prefillTurns, value: typeof library.prefillTokens) => {
      const count = Number(read(turns, info));
      return count === 0 ? 0 : Number(read(value, info, count - 1));
    };
    const prefill_tokens = lastTurn(library.prefillTurns, library.prefillTokens);
    const completion_tokens = lastTurn(library.decodeTurns, library.decodeTokens);
    const text = typeof reply.content === "string" ? reply.content
      : (reply.content ?? []).map(part => part.type === "text" ? part.text ?? "" : "").join("");
    return {
      type: "generated",
      content: text,
      finish_reason: reply.finish_reason ?? null,
      prefill_tokens,
      cached_tokens: Math.max(0, Number(read(library.getTokenCount, conversation)) - prefill_tokens - completion_tokens),
      completion_tokens,
      decode_tokens_per_second: lastTurn(library.decodeTurns, library.decodeRate),
      elapsed_ms,
    };
  } finally {
    for (const release of releases.reverse()) release();
  }
}
