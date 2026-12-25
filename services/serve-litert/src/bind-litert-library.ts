/** Which LiteRT-LM library functions does the engine process call, and how do their failures surface? */
import koffi from "koffi";

/** A library handle; koffi hands pointers over as addresses. */
export type Handle = bigint;
type Call = (...args: unknown[]) => void;

export class LibraryFailure extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "LibraryFailure";
  }
}

for (const name of [
  "LiteRtLmEngineSettings", "LiteRtLmEngine", "LiteRtLmSessionConfig", "LiteRtLmSamplerParams",
  "LiteRtLmConversationConfig", "LiteRtLmConversation", "LiteRtLmConversationOptionalArgs",
  "LiteRtLmThinkingConfig", "LiteRtLmJsonResponse", "LiteRtLmBenchmarkInfo",
]) koffi.opaque(name);

export function bindLibrary(path: string) {
  const library = koffi.load(path);
  // The library keeps each failure's message on the calling thread, so it is read straight after the call.
  const lastError = library.func("const char *litert_lm_get_last_error_message()");
  const fallible = (prototype: string): Call => {
    const run = library.func(prototype);
    return (...args) => {
      const status = run(...args) as number;
      if (status !== 0) throw new LibraryFailure(status, lastError() ?? "no error message");
    };
  };
  const release = (name: string, type: string): Call => library.func(`void ${name}(${type} *handle)`);

  const version = [[0], [0], [0]];
  fallible("int litert_lm_get_api_version(_Out_ int *major, _Out_ int *minor, _Out_ int *patch)")(...version);
  const [major, minor, patch] = version.map(part => part[0]!);
  // 1.2 added the finish reason to a blocking reply.
  if (major !== 1 || minor! < 2) throw new Error(`The LiteRT-LM library has C API ${major}.${minor}.${patch}; 1.2 or a later 1.x is needed`);

  return {
    setMinLogLevel: fallible("int litert_lm_set_min_log_level(int level)"),

    createEngineSettings: fallible("int litert_lm_engine_settings_create(const char *model_path, const char *backend, "
      + "const char *vision_backend, const char *audio_backend, _Out_ LiteRtLmEngineSettings **out)"),
    setThreads: fallible("int litert_lm_engine_settings_set_num_threads(LiteRtLmEngineSettings *settings, int threads)"),
    setMaxTokens: fallible("int litert_lm_engine_settings_set_max_num_tokens(LiteRtLmEngineSettings *settings, int tokens)"),
    setRingBuffers: fallible("int litert_lm_engine_settings_set_use_ringbuffers_local_attention("
      + "LiteRtLmEngineSettings *settings, bool use)"),
    enableBenchmark: fallible("int litert_lm_engine_settings_enable_benchmark(LiteRtLmEngineSettings *settings)"),
    deleteEngineSettings: release("litert_lm_engine_settings_delete", "LiteRtLmEngineSettings"),
    createEngine: fallible("int litert_lm_engine_create(const LiteRtLmEngineSettings *settings, _Out_ LiteRtLmEngine **out)"),

    createSessionConfig: fallible("int litert_lm_session_config_create(_Out_ LiteRtLmSessionConfig **out)"),
    setSessionSampler: fallible("int litert_lm_session_config_set_sampler_params("
      + "LiteRtLmSessionConfig *config, const LiteRtLmSamplerParams *sampler)"),
    deleteSessionConfig: release("litert_lm_session_config_delete", "LiteRtLmSessionConfig"),

    createSampler: fallible("int litert_lm_sampler_params_create(int type, _Out_ LiteRtLmSamplerParams **out)"),
    setTopK: fallible("int litert_lm_sampler_params_set_top_k(LiteRtLmSamplerParams *params, int32_t top_k)"),
    setTopP: fallible("int litert_lm_sampler_params_set_top_p(LiteRtLmSamplerParams *params, float top_p)"),
    setTemperature: fallible("int litert_lm_sampler_params_set_temperature(LiteRtLmSamplerParams *params, float temperature)"),
    setSeed: fallible("int litert_lm_sampler_params_set_seed(LiteRtLmSamplerParams *params, int32_t seed)"),
    deleteSampler: release("litert_lm_sampler_params_delete", "LiteRtLmSamplerParams"),

    createThinking: fallible("int litert_lm_thinking_config_create(_Out_ LiteRtLmThinkingConfig **out)"),
    enableThinking: fallible("int litert_lm_thinking_config_set_enable_thinking(LiteRtLmThinkingConfig *config, bool enable)"),
    setThinkingBudget: fallible("int litert_lm_thinking_config_set_thinking_token_budget(LiteRtLmThinkingConfig *config, int tokens)"),
    deleteThinking: release("litert_lm_thinking_config_delete", "LiteRtLmThinkingConfig"),

    createConversationConfig: fallible("int litert_lm_conversation_config_create(_Out_ LiteRtLmConversationConfig **out)"),
    setConversationSession: fallible("int litert_lm_conversation_config_set_session_config("
      + "LiteRtLmConversationConfig *config, const LiteRtLmSessionConfig *session)"),
    setConversationThinking: fallible("int litert_lm_conversation_config_set_thinking_config("
      + "LiteRtLmConversationConfig *config, const LiteRtLmThinkingConfig *thinking)"),
    setHistory: fallible("int litert_lm_conversation_config_set_messages(LiteRtLmConversationConfig *config, const char *messages)"),
    setConstrainedDecoding: fallible("int litert_lm_conversation_config_set_enable_constrained_decoding("
      + "LiteRtLmConversationConfig *config, bool enable)"),
    setConstraintProvider: fallible("int litert_lm_conversation_config_set_constraint_provider("
      + "LiteRtLmConversationConfig *config, int provider)"),
    deleteConversationConfig: release("litert_lm_conversation_config_delete", "LiteRtLmConversationConfig"),

    createConversation: fallible("int litert_lm_conversation_create(LiteRtLmEngine *engine, "
      + "LiteRtLmConversationConfig *config, _Out_ LiteRtLmConversation **out)"),
    deleteConversation: release("litert_lm_conversation_delete", "LiteRtLmConversation"),

    createSendOptions: fallible("int litert_lm_conversation_optional_args_create(_Out_ LiteRtLmConversationOptionalArgs **out)"),
    setMaxOutputTokens: fallible("int litert_lm_conversation_optional_args_set_max_output_tokens("
      + "LiteRtLmConversationOptionalArgs *options, int tokens)"),
    setConstraint: fallible("int litert_lm_conversation_optional_args_set_constraint("
      + "LiteRtLmConversationOptionalArgs *options, int type, const char *constraint)"),
    deleteSendOptions: release("litert_lm_conversation_optional_args_delete", "LiteRtLmConversationOptionalArgs"),

    sendMessage: fallible("int litert_lm_conversation_send_message(LiteRtLmConversation *conversation, "
      + "const char *message, const char *extra_context, const LiteRtLmConversationOptionalArgs *options, "
      + "_Out_ LiteRtLmJsonResponse **out)"),
    readResponse: fallible("int litert_lm_json_response_get_string(const LiteRtLmJsonResponse *response, _Out_ const char **out)"),
    deleteResponse: release("litert_lm_json_response_delete", "LiteRtLmJsonResponse"),

    getTokenCount: fallible("int litert_lm_conversation_get_token_count(LiteRtLmConversation *conversation, _Out_ size_t *out)"),
    getBenchmark: fallible("int litert_lm_conversation_get_benchmark_info("
      + "LiteRtLmConversation *conversation, _Out_ LiteRtLmBenchmarkInfo **out)"),
    prefillTurns: fallible("int litert_lm_benchmark_info_get_num_prefill_turns(const LiteRtLmBenchmarkInfo *info, _Out_ size_t *out)"),
    prefillTokens: fallible("int litert_lm_benchmark_info_get_prefill_token_count_at("
      + "const LiteRtLmBenchmarkInfo *info, size_t turn, _Out_ size_t *out)"),
    decodeTurns: fallible("int litert_lm_benchmark_info_get_num_decode_turns(const LiteRtLmBenchmarkInfo *info, _Out_ size_t *out)"),
    decodeTokens: fallible("int litert_lm_benchmark_info_get_decode_token_count_at("
      + "const LiteRtLmBenchmarkInfo *info, size_t turn, _Out_ size_t *out)"),
    decodeRate: fallible("int litert_lm_benchmark_info_get_decode_tokens_per_sec_at("
      + "const LiteRtLmBenchmarkInfo *info, size_t turn, _Out_ double *out)"),
    deleteBenchmark: release("litert_lm_benchmark_info_delete", "LiteRtLmBenchmarkInfo"),
  };
}

export type LiteRtLm = ReturnType<typeof bindLibrary>;

/** Every constructor and getter writes its result through its last argument. */
export function read<T = Handle>(call: Call, ...args: unknown[]): T {
  const out: [unknown] = [null];
  call(...args, out);
  if (out[0] === null) throw new LibraryFailure(2, "the library returned nothing");
  return out[0] as T;
}
