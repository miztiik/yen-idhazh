/** How is the production judge captured without losing completed readings on failure? */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  deriveEvaluationDocumentSha256,
  deriveEvaluationRunHeaderSha256,
  deriveEvaluationTextDigest,
  EVALUATION_RUN_VERSION,
  EvaluationCaseRunSchema,
  EvaluationModelRefSchema,
  EvaluationReadingSchema,
  EvaluationRunSchema,
  EvaluationSetSchema,
  formatEvaluationCanonicalJson,
  HostFingerprintRowSchema,
  SelectedModelSchema,
  type EvaluationCase,
  type EvaluationCaseRun,
  type EvaluationModelRef,
  type EvaluationReading,
  type EvaluationRun,
  type EvaluationSet,
  type EvaluationSplit,
  type HostFingerprintRow,
  type ReadingRefusalReason,
  type SameStoryVerdict,
} from "@idhazh/common-contracts";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import type { ModelObservation } from "@idhazh/common-contracts/schemas/llama-serving";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import { GenerateModelCompletionRequestSchema } from "@idhazh/llama-serving/contracts";
import { bindObservationToPreset, requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset, type ServingPreset } from "@idhazh/llama-serving/settings";
import { applyJudgeServerOverrides } from "@idhazh/model-guardrails/judge-server-overrides";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { canonicalSimilarityJson, jsonFloat } from "./canonical-similarity-json";
import { explanationAnswerBytes, similarityBoundedReading, similarityReadingStamp, similarityUserTurn } from "./derive-similarity-reading";
import {
  DEFAULT_CONFIG_DIR,
  loadSimilarityEvaluationTuning,
  REPO_ROOT,
  resolvePrivateEvaluationOutput,
  validateEvaluationSetInputs,
} from "./freeze-similarity-evaluation";
import { readChatVerdict, verdictJsonSchema } from "./read-chat-verdict";
import { boundedReasoningBudget } from "./declare-similarity-settings";
import type { ExplanationKnobs } from "./declare-similarity-settings";
import {
  decodeUtf8,
  readSimilaritySystemPrompt,
  SimilarityAppSchema,
  type SimilarityConfig,
} from "./read-similarity-config";
import {
  CANARY_FILE,
  JUDGE_FILE,
  readSimilarityReviewSettings,
  type ReviewJudgeKnobs,
} from "./read-similarity-preparation-settings";
import { similarityChatRequest } from "./score-chat-pair";

const DEFAULT_MAX_TOKENS = 8192;

const OfflineAppSchema = z.object({
  prompt_files: SimilarityAppSchema.shape.prompt_files,
});

const JudgeModelSourceSchema = z.object({
  lifecycle_status: z.enum(["active", "paused"]),
  runs_model: z.literal(true),
  models_file: SelectedModelSchema.shape.models_file,
  server_overrides: SelectedModelSchema.shape.server_overrides,
});

const LegacyModelMetadata = EvaluationModelRefSchema.pick({
  inference: true, request: true, draft: true, revision: true, sha256: true, byte_count: true, companion_files: true,
}).extend({ declared_for: EvaluationModelRefSchema.shape.sha256 });

function serializeJudgeSettingsForDigest(judge: ReviewJudgeKnobs): Record<string, unknown> {
  const { draw, thresholds, diagnostics } = judge;
  const serializedDraw: Record<string, unknown> = {
    bucket_weights: draw.bucket_weights,
    coarse_slice_width: jsonFloat(draw.coarse_slice_width),
    min_pairs_per_slice: draw.min_pairs_per_slice,
    pair_budget: draw.pair_budget,
    slice_overflow_factor: jsonFloat(draw.slice_overflow_factor),
    slice_width: jsonFloat(draw.slice_width),
    thin_band_half_width: jsonFloat(draw.thin_band_half_width),
    thresholds_lookback_days: draw.thresholds_lookback_days,
  };
  if (draw.lower_slice_edge_ratio != null) {
    serializedDraw.lower_slice_edge_ratio = jsonFloat(draw.lower_slice_edge_ratio);
  }
  if (draw.upper_slice_edge_ratio != null) {
    serializedDraw.upper_slice_edge_ratio = jsonFloat(draw.upper_slice_edge_ratio);
  }
  const serializedJudge: Record<string, unknown> = {
    diagnostics: {
      cutoff: jsonFloat(diagnostics.cutoff),
      fit_pair_limit: diagnostics.fit_pair_limit,
      probability_bins: diagnostics.probability_bins,
      score_baseline_days: diagnostics.score_baseline_days,
      score_baseline_lookback_days: diagnostics.score_baseline_lookback_days,
      score_bins: diagnostics.score_bins,
      score_psi_share_floor: jsonFloat(diagnostics.score_psi_share_floor),
    },
    draw: serializedDraw,
    flush_every_pairs: judge.flush_every_pairs,
    judge_temperature: jsonFloat(judge.judge_temperature),
    reasoning: judge.reasoning,
    ...(judge.explanation.enabled ? { explanation: judge.explanation } : {}),
    thresholds: {
      far_gap: jsonFloat(thresholds.far_gap),
      far_gap_step: jsonFloat(thresholds.far_gap_step),
      highest_upper_threshold: jsonFloat(thresholds.highest_upper_threshold),
      ignore_range: jsonFloat(thresholds.ignore_range),
      lower_share_level: jsonFloat(thresholds.lower_share_level),
      lower_start: jsonFloat(thresholds.lower_start),
      lowest_lower_threshold: jsonFloat(thresholds.lowest_lower_threshold),
      max_window_nights: thresholds.max_window_nights,
      minimum_usable_pairs: thresholds.minimum_usable_pairs,
      narrowing_step: jsonFloat(thresholds.narrowing_step),
      near_threshold_width: jsonFloat(thresholds.near_threshold_width),
      nights_running_required: thresholds.nights_running_required,
      pull_minimum_nights: thresholds.pull_minimum_nights,
      pull_spread: jsonFloat(thresholds.pull_spread),
      pull_start_steepness: jsonFloat(thresholds.pull_start_steepness),
      pull_window_nights: thresholds.pull_window_nights,
      smallest_gap: jsonFloat(thresholds.smallest_gap),
      upper_share_level: jsonFloat(thresholds.upper_share_level),
      upper_start: jsonFloat(thresholds.upper_start),
      widening_step: jsonFloat(thresholds.widening_step),
      window_nights: thresholds.window_nights,
    },
    version: judge.version,
  };
  if (judge.request_timeout_minutes !== null) {
    serializedJudge.request_timeout_minutes = jsonFloat(judge.request_timeout_minutes);
  }
  return serializedJudge;
}

export function deriveChatEnvelopeSha256(thinkingClose: string | null): string {
  return deriveEvaluationTextDigest(["", "", "", "", "", "own_turn", "", thinkingClose ?? ""].join("\n"));
}

type OfflineSimilarityConfig = {
  configDir: string;
  timeoutMs: number;
  system: string;
  judge: ReviewJudgeKnobs;
  serverOverrides: Record<string, number>;
  model: ServingPreset["entry"];
  preset: ServingPreset;
  effectiveServer: ServingPreset["entry"]["server"];
  rawModel: unknown;
  thinks: boolean;
  configSha256: string;
  envelopeSha256: string;
  stamp: ReturnType<typeof similarityReadingStamp>;
  buildRequest: (leftSummary: string, rightSummary: string) => Record<string, unknown>;
};
export type OfflineSimilarityRuntime = OfflineSimilarityConfig & { modelRef: EvaluationModelRef };

export async function readOfflineSimilarityConfig(configDir = DEFAULT_CONFIG_DIR, repoRoot = REPO_ROOT): Promise<OfflineSimilarityConfig> {
  const root = resolve(configDir);
  const [reviewSettings, appBytes, judgeBytes, canaryBytes] = await Promise.all([
    readSimilarityReviewSettings(root),
    readCouncilFile(root, "idhazh.json"),
    readCouncilFile(root, JUDGE_FILE),
    readCouncilFile(root, CANARY_FILE),
  ]);
  await reviewSettings.readCanaries();
  const app = OfflineAppSchema.parse(JSON.parse(decodeUtf8(appBytes)));
  const modelSource = JudgeModelSourceSchema.parse(JSON.parse(decodeUtf8(judgeBytes)));
  const [presetBytes, promptBytes, preset] = await Promise.all([
    readCouncilFile(root, modelSource.models_file),
    readCouncilFile(root, app.prompt_files.compare_articles),
    readServingPreset({ configRoot: root, modelsFile: modelSource.models_file, authorityRoot: join(repoRoot, "config") }),
  ]);
  if (createHash("sha256").update(presetBytes).digest("hex") !== preset.preset_sha256) {
    throw new Error("Similarity model configuration changed while reading");
  }
  const rawSummarizer = preset.entry;
  const rawModel = z.object({ summarizer: z.unknown() }).parse(JSON.parse(decodeUtf8(presetBytes))).summarizer;
  const effectiveServer = applyJudgeServerOverrides(rawSummarizer, modelSource.server_overrides);
  const judge = reviewSettings.judge;
  const system = await readSimilaritySystemPrompt(root, app.prompt_files.compare_articles, judge.explanation);
  const budget = boundedReasoningBudget(judge.reasoning);
  const thinks = judge.reasoning.mode === "on";
  // A capped setting is checked against the preset, closing frame included, by similarityBoundedReading below.
  if (thinks && budget === null && rawSummarizer.thinking_close === null) {
    throw new Error(
      `Similarity requires the selected thinking preset: reasoning.mode is "on", but config/${modelSource.models_file} `
      + 'declares no thinking_close. Set reasoning.mode "off" or name a preset that declares thinking_close.',
    );
  }
  const grammar = budget !== null
    ? similarityBoundedReading(rawSummarizer, budget, judge.explanation).grammar
    : canonicalSimilarityJson(verdictJsonSchema(judge.explanation), false);
  const stamp = similarityReadingStamp(system, rawSummarizer.id, judge.judge_temperature, grammar, judge.explanation);

  const inputs = [
    { path: "config/idhazh.json", bytes: appBytes },
    { path: `config/${CANARY_FILE}`, bytes: canaryBytes },
    { path: `config/${JUDGE_FILE}`, bytes: judgeBytes },
    { path: `config/${modelSource.models_file}`, bytes: presetBytes },
    { path: `config/${app.prompt_files.compare_articles}`, bytes: promptBytes },
  ]
    .map(entry => ({
      path: entry.path,
      sha256: createHash("sha256").update(entry.bytes).digest("hex"),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const configSha256 = deriveEvaluationTextDigest(
    canonicalSimilarityJson({
      inputs,
      judge: serializeJudgeSettingsForDigest(judge),
    }, true),
  );

  const timeoutMinutes = judge.request_timeout_minutes ?? rawSummarizer.request_timeout_minutes;
  const timeoutMs = Math.max(1, Math.round(timeoutMinutes * 60_000));
  const envelopeSha256 = deriveChatEnvelopeSha256(rawSummarizer.thinking_close);

  const buildRequest = (leftSummary: string, rightSummary: string): Record<string, unknown> => {
    if (budget !== null) {
      const configForChat: SimilarityConfig = {
        judge: {
          version: judge.version,
          lifecycle_status: modelSource.lifecycle_status,
          runs_model: true,
          models_file: modelSource.models_file,
          server_overrides: modelSource.server_overrides,
          draw: { pair_budget: judge.draw.pair_budget },
          flush_every_pairs: judge.flush_every_pairs,
          judge_temperature: 0,
          request_timeout_minutes: judge.request_timeout_minutes,
          reasoning: { mode: "on", budget_tokens: budget },
          explanation: judge.explanation,
        },
        model: { ...rawSummarizer, server: effectiveServer },
        canaries: [],
        system,
        windowHours: 36,
      };
      return similarityChatRequest(configForChat, leftSummary, rightSummary);
    }
    const { max_tokens: configuredMax, ...sampling } = rawSummarizer.sampling;
    const maxTokens = typeof configuredMax === "number" && Number.isInteger(configuredMax) && configuredMax > 0
      ? configuredMax
      : DEFAULT_MAX_TOKENS;
    return {
      ...sampling,
      temperature: judge.judge_temperature,
      model: rawSummarizer.id,
      max_tokens: maxTokens + explanationAnswerBytes(judge.explanation),
      n: 1,
      stream: false,
      cache_prompt: !Object.hasOwn(effectiveServer, "--no-cache-prompt"),
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "similarity_verdict",
          strict: true,
          schema: verdictJsonSchema(judge.explanation),
        },
      },
      stop: [],
      ...buildReasoningRequestFields({
        chatTemplateKwargs: rawSummarizer.chat_template_kwargs,
        thinking: thinks,
      }),
      messages: [
        { role: "system", content: system },
        { role: "user", content: similarityUserTurn(leftSummary, rightSummary) },
      ],
    };
  };

  return {
    configDir: root,
    timeoutMs,
    system,
    judge,
    serverOverrides: modelSource.server_overrides,
    model: rawSummarizer,
    preset, rawModel, effectiveServer,
    thinks,
    configSha256,
    envelopeSha256,
    stamp,
    buildRequest,
  };
}

function observedModelRef(config: OfflineSimilarityConfig, value: ModelObservation): EvaluationModelRef {
  const { model, preset, effectiveServer } = config;
  const observation = requireMatchingModelObservation(preset, value);
  const [primary, ...companions] = observation.files;
  const companion_files = companions.map(({ repo, revision, file, byte_count, content_id }, i) => {
    if (content_id.kind !== "sha256") throw new Error("The evaluation format requires SHA-256 companion identities");
    return { repo, revision, file, byte_count, sha256: content_id.digest, flag: model.companion_files[i]?.flag ?? null };
  });
  return EvaluationModelRefSchema.parse({
    id: model.id, repo: primary.repo, revision: primary.revision, file: primary.file, quantisation: model.quantisation,
    sha256: primary.content_id.digest, byte_count: primary.byte_count, hf_base_repo: model.hf_base_repo,
    server: effectiveServer, companion_files,
  });
}

export async function loadOfflineSimilarityRuntime(
  configDir = DEFAULT_CONFIG_DIR, provenance: { repoRoot?: string; recorded?: EvaluationModelRef } = {},
): Promise<OfflineSimilarityRuntime> {
  const config = await readOfflineSimilarityConfig(configDir, provenance.repoRoot);
  const { model, effectiveServer } = config;
  const legacy = LegacyModelMetadata.safeParse(config.rawModel);
  const recorded = provenance.recorded;
  if (recorded !== undefined && (recorded.id !== model.id || recorded.repo !== model.repo || recorded.file !== model.file
    || recorded.quantisation !== model.quantisation || !isDeepStrictEqual(recorded.server, effectiveServer)
    || recorded.companion_files.length !== model.companion_files.length
    || recorded.companion_files.some((file, i) => file.repo !== model.companion_files[i]?.repo
      || file.file !== model.companion_files[i]?.file || file.flag !== (model.companion_files[i]?.flag ?? null)))) {
    throw new Error("Recorded model does not match the selected evaluation configuration");
  }
  const modelRef = recorded ?? EvaluationModelRefSchema.parse({
    id: model.id, repo: model.repo, file: model.file, quantisation: model.quantisation,
    hf_base_repo: model.hf_base_repo, server: effectiveServer,
    ...(legacy.success && legacy.data.sha256 === legacy.data.declared_for ? {
      revision: legacy.data.revision, sha256: legacy.data.sha256, byte_count: legacy.data.byte_count,
      inference: legacy.data.inference, request: legacy.data.request, draft: legacy.data.draft,
      companion_files: legacy.data.companion_files,
    } : {}),
  });
  return { ...config, modelRef };
}

export async function openSimilarityEvaluationServing(input: {
  configDir: string; repoRoot: string; signal?: AbortSignal;
}) {
  const config = await readOfflineSimilarityConfig(input.configDir, input.repoRoot);
  const { client, binding } = createBoundServingClient({ root: input.repoRoot, signal: input.signal });
  const modelRef = observedModelRef(config, binding.model_observation);
  if (!isDeepStrictEqual(config.effectiveServer, config.preset.entry.server)) {
    throw new Error("Stage the judge preset with its effective server flags before opening live evaluation");
  }
  const ready = await client.readiness();
  if (ready.model_id !== modelRef.id || ready.preset_sha256 !== config.preset.preset_sha256
    || ready.weights_sha256 !== modelRef.sha256 || ready.runtime_build !== binding.llama_cpp_release.build) {
    throw new Error("Serving readiness differs from the observed evaluation model");
  }
  return { runtime: { ...config, modelRef }, client, binding };
}

export function pairSimilarityEvaluationConfig(
  off: OfflineSimilarityRuntime, on: OfflineSimilarityConfig, observation: ModelObservation,
): OfflineSimilarityRuntime {
  if (off.judge.explanation.enabled || !on.judge.explanation.enabled
    || off.preset.native.url !== on.preset.native.url || !isDeepStrictEqual(off.effectiveServer, on.effectiveServer)
    || !isDeepStrictEqual(on.effectiveServer, on.preset.entry.server)) {
    throw new Error("Paired measurement requires the same model destination and effective server flags");
  }
  const modelRef = observedModelRef(on, bindObservationToPreset(on.preset, observation));
  if (!isDeepStrictEqual(off.modelRef, modelRef)) throw new Error("Paired measurement requires the same observed artifacts");
  return { ...on, modelRef };
}

export type EvaluationEventSink = (line: string) => void;

const defaultStderrSink: EvaluationEventSink = line => writeEventLine(JSON.parse(line), line);

export function emitEvaluationEvent(
  payload: Record<string, unknown>,
  level: "INFO" | "WARNING" = "INFO",
  sink: EvaluationEventSink = defaultStderrSink,
): void {
  const at = `${new Date().toISOString().slice(0, 19)}Z`;
  sink(JSON.stringify({ at, level, ...payload }));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonNegativeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

export type ClassifiedChatReply = {
  verdict: SameStoryVerdict | null;
  refusalReason: ReadingRefusalReason | null;
  promptTokens: number;
  completionTokens: number;
  usageReported: boolean;
  prefillMs: number | null;
  decodeMs: number | null;
  cachedTokens: number | null;
};

export function classifyChatReply(rawText: string, explanation?: ExplanationKnobs): ClassifiedChatReply {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      verdict: null,
      refusalReason: "invalid_literal",
      promptTokens: 0,
      completionTokens: 0,
      usageReported: false,
      prefillMs: null,
      decodeMs: null,
      cachedTokens: null,
    };
  }
  if (!isPlainObject(parsed)) {
    return {
      verdict: null,
      refusalReason: "invalid_literal",
      promptTokens: 0,
      completionTokens: 0,
      usageReported: false,
      prefillMs: null,
      decodeMs: null,
      cachedTokens: null,
    };
  }
  const usage = isPlainObject(parsed.usage) ? parsed.usage : {};
  const promptCount = nonNegativeInt(usage.prompt_tokens);
  const completionCount = nonNegativeInt(usage.completion_tokens);
  const promptTokens = promptCount ?? 0;
  const completionTokens = completionCount ?? 0;
  const usageReported = promptCount !== null && completionCount !== null;

  const timings = isPlainObject(parsed.timings) ? parsed.timings : null;
  const predictedMs = timings !== null && typeof timings.predicted_ms === "number" && Number.isFinite(timings.predicted_ms)
    ? timings.predicted_ms
    : null;
  const promptMs = timings !== null && typeof timings.prompt_ms === "number" && Number.isFinite(timings.prompt_ms)
    ? timings.prompt_ms
    : null;
  const cacheN = timings !== null ? nonNegativeInt(timings.cache_n) : null;
  const evaluated = promptCount ?? nonNegativeInt(parsed.tokens_evaluated) ?? (
    timings !== null && nonNegativeInt(timings.prompt_n) !== null
      ? nonNegativeInt(timings.prompt_n)! + (cacheN ?? 0)
      : 0
  );
  const predicted = completionCount ?? nonNegativeInt(parsed.tokens_predicted) ?? (timings !== null ? nonNegativeInt(timings.predicted_n) ?? 0 : 0);
  const timed = predicted > 0 && predictedMs !== null && predictedMs > 0;
  const prefillMs = timed && promptMs !== null ? promptMs : null;
  const decodeMs = timed ? predictedMs : null;

  if ("error" in parsed || !Array.isArray(parsed.choices) || parsed.choices.length !== 1 || !isPlainObject(parsed.choices[0])) {
    return {
      verdict: null,
      refusalReason: "invalid_literal",
      promptTokens: evaluated,
      completionTokens: predicted,
      usageReported,
      prefillMs,
      decodeMs,
      cachedTokens: cacheN,
    };
  }
  const choice = parsed.choices[0];
  if (choice.finish_reason !== "stop") {
    return {
      verdict: null,
      refusalReason: "invalid_finish",
      promptTokens: evaluated,
      completionTokens: predicted,
      usageReported,
      prefillMs,
      decodeMs,
      cachedTokens: cacheN,
    };
  }
  const message = choice.message;
  if (!isPlainObject(message) || message.role !== "assistant") {
    return {
      verdict: null,
      refusalReason: "invalid_literal",
      promptTokens: evaluated,
      completionTokens: predicted,
      usageReported,
      prefillMs,
      decodeMs,
      cachedTokens: cacheN,
    };
  }
  if (message.refusal !== undefined && message.refusal !== null) {
    return {
      verdict: null,
      refusalReason: "refusal",
      promptTokens: evaluated,
      completionTokens: predicted,
      usageReported,
      prefillMs,
      decodeMs,
      cachedTokens: cacheN,
    };
  }
  if (
    (message.tool_calls !== undefined && message.tool_calls !== null && (!Array.isArray(message.tool_calls) || message.tool_calls.length > 0))
    || (message.function_call !== undefined && message.function_call !== null)
  ) {
    return {
      verdict: null,
      refusalReason: "invalid_literal",
      promptTokens: evaluated,
      completionTokens: predicted,
      usageReported,
      prefillMs,
      decodeMs,
      cachedTokens: cacheN,
    };
  }
  const checked = readChatVerdict(parsed, explanation);
  return {
    verdict: checked.verdict,
    refusalReason: checked.verdict === null ? "invalid_literal" : null,
    promptTokens: evaluated,
    completionTokens: predicted,
    usageReported,
    prefillMs,
    decodeMs,
    cachedTokens: cacheN,
  };
}

export type EvaluationChatTransport = (requestJson: string, signal?: AbortSignal) => Promise<string>;

export function createEvaluationChatTransport(
  client: ReturnType<typeof createBoundServingClient>["client"], timeoutMs: number,
): EvaluationChatTransport {
  return async (requestJson, signal) => {
    const limit = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, limit]) : limit;
    const request = GenerateModelCompletionRequestSchema.parse(JSON.parse(requestJson));
    return JSON.stringify(await client.complete(request, combined));
  };
}

export function utcNowTimestamp(): string {
  return `${new Date().toISOString().slice(0, 19)}Z`;
}

export function selectEvaluationSplitCases(evaluation: EvaluationSet, split: EvaluationSplit): EvaluationCase[] {
  const selected = evaluation.cases.filter(entry => entry.split === split);
  if (selected.length === 0) {
    throw new Error("the selected evaluation split has no cases");
  }
  return selected;
}

export async function startSimilarityEvaluationRun(input: {
  evaluation: EvaluationSet;
  split: EvaluationSplit;
  runtime: OfflineSimilarityRuntime;
  host: HostFingerprintRow;
  gitSha: string;
  startedAt?: string;
}): Promise<EvaluationRun> {
  const tuning = await loadSimilarityEvaluationTuning(input.runtime.configDir);
  validateEvaluationSetInputs(input.evaluation, { maxCases: tuning.max_cases });
  const selected = selectEvaluationSplitCases(input.evaluation, input.split);
  return EvaluationRunSchema.parse({
    version: EVALUATION_RUN_VERSION,
    set_sha256: deriveEvaluationDocumentSha256(input.evaluation),
    split: input.split,
    model: input.runtime.modelRef,
    config_sha256: input.runtime.configSha256,
    prompt_digest: input.runtime.stamp.prompt_digest,
    grammar_digest: input.runtime.stamp.grammar_digest,
    judge_policy_version: input.runtime.stamp.judge_policy_version,
    envelope_sha256: input.runtime.envelopeSha256,
    git_sha: input.gitSha,
    started_at: input.startedAt ?? utcNowTimestamp(),
    finished_at: null,
    host: input.host,
    state: "not_run",
    cases: selected.map(entry => ({
      case_id: entry.case_id,
      input_sha256: entry.input_sha256,
      forward: null,
      reverse: null,
    })),
  });
}

export function captureEvaluationRunPath(
  run: EvaluationRun,
  outputRoot: string,
  repoRoot = REPO_ROOT,
): string {
  const identity = deriveEvaluationRunHeaderSha256(run);
  return resolvePrivateEvaluationOutput(outputRoot, `run-${identity}.json`, repoRoot);
}

export async function captureSingleEvaluationReading(input: {
  caseEntry: EvaluationCase;
  reverse: boolean;
  runtime: OfflineSimilarityRuntime;
  transport: EvaluationChatTransport;
  signal?: AbortSignal;
  eventSink?: EvaluationEventSink;
}): Promise<EvaluationReading> {
  const [left, right] = input.reverse
    ? [input.caseEntry.right, input.caseEntry.left]
    : [input.caseEntry.left, input.caseEntry.right];
  const requestBody = input.runtime.buildRequest(left.summary, right.summary);
  const requestJson = JSON.stringify(requestBody);
  const started = performance.now();
  const rawResponse = await input.transport(requestJson, input.signal);
  const elapsedSeconds = (performance.now() - started) / 1000;
  const classified = classifyChatReply(rawResponse, input.runtime.judge.explanation);
  if (classified.refusalReason !== null) {
    emitEvaluationEvent({
      event: "evaluation-reading-refused",
      case_id: input.caseEntry.case_id,
      order: input.reverse ? "reverse" : "forward",
      reason: classified.refusalReason,
    }, "WARNING", input.eventSink);
  }
  return EvaluationReadingSchema.parse({
    verdict: classified.verdict,
    grammar_applied: classified.verdict !== null,
    refusal_reason: classified.refusalReason,
    prompt_tokens: classified.promptTokens,
    completion_tokens: classified.completionTokens,
    elapsed_seconds: elapsedSeconds,
    first_token_margin: null,
    first_token_window: null,
    thinking_spans: input.runtime.thinks ? 1 : 0,
    request_json: [requestJson],
    raw_response: [rawResponse],
    usage_reported: classified.usageReported,
  });
}

export async function captureSimilarityEvaluation(input: {
  evaluation: EvaluationSet;
  split: EvaluationSplit;
  runtime: OfflineSimilarityRuntime;
  host: HostFingerprintRow;
  gitSha: string;
  outputRoot: string;
  repoRoot?: string;
  transport?: EvaluationChatTransport;
  now?: () => string;
  signal?: AbortSignal;
  eventSink?: EvaluationEventSink;
}): Promise<{ run: EvaluationRun; path: string }> {
  const now = input.now ?? utcNowTimestamp;
  const repoRoot = input.repoRoot ?? REPO_ROOT;
  const live = input.transport === undefined ? await openSimilarityEvaluationServing({
    configDir: input.runtime.configDir, repoRoot, ...(input.signal === undefined ? {} : { signal: input.signal }),
  }) : undefined;
  const runtime = live?.runtime ?? input.runtime;
  const transport = input.transport ?? createEvaluationChatTransport(live!.client, runtime.timeoutMs);
  let run = await startSimilarityEvaluationRun({
    evaluation: input.evaluation,
    split: input.split,
    runtime,
    host: input.host,
    gitSha: input.gitSha,
    startedAt: now(),
  });
  const outputPath = captureEvaluationRunPath(run, input.outputRoot, repoRoot);
  if (existsSync(outputPath)) {
    throw new Error("this capture identity already exists; no automatic retry or overwrite");
  }
  await mkdir(dirname(outputPath), { recursive: true });
  await writeAtomically(outputPath, Buffer.from(formatEvaluationCanonicalJson(run), "utf8"));
  emitEvaluationEvent({
    event: "evaluation-capture-started",
    file: basename(outputPath),
  }, "INFO", input.eventSink);

  run = EvaluationRunSchema.parse({ ...run, state: "incomplete" });
  await writeAtomically(outputPath, Buffer.from(formatEvaluationCanonicalJson(run), "utf8"));

  const casesById = new Map(input.evaluation.cases.map(entry => [entry.case_id, entry]));

  for (let index = 0; index < run.cases.length; index++) {
    let caseRun: EvaluationCaseRun = run.cases[index]!;
    const caseEntry = casesById.get(caseRun.case_id)!;
    for (const reverse of [false, true]) {
      const reloaded = await readOfflineSimilarityConfig(runtime.configDir, repoRoot);
      if (reloaded.configSha256 !== run.config_sha256) {
        throw new Error("judge configuration changed during capture");
      }
      const reading = await captureSingleEvaluationReading({
        caseEntry,
        reverse,
        runtime,
        transport,
        ...(input.signal ? { signal: input.signal } : {}),
        ...(input.eventSink ? { eventSink: input.eventSink } : {}),
      });
      caseRun = EvaluationCaseRunSchema.parse({
        ...caseRun,
        [reverse ? "reverse" : "forward"]: reading,
      });
      const updatedCases = [...run.cases];
      updatedCases[index] = caseRun;
      run = EvaluationRunSchema.parse({ ...run, cases: updatedCases });
      await writeAtomically(outputPath, Buffer.from(formatEvaluationCanonicalJson(run), "utf8"));
    }
  }

  run = EvaluationRunSchema.parse({
    ...run,
    state: "captured",
    finished_at: now(),
  });
  await writeAtomically(outputPath, Buffer.from(formatEvaluationCanonicalJson(run), "utf8"));
  return { run, path: outputPath };
}

export async function captureSimilarityEvaluationFile(input: {
  setPath: string;
  split: EvaluationSplit;
  hostPath: string;
  gitSha: string;
  outputRoot: string;
  configDir?: string;
  repoRoot?: string;
  transport?: EvaluationChatTransport;
  now?: () => string;
  signal?: AbortSignal;
  eventSink?: EvaluationEventSink;
}): Promise<{ run: EvaluationRun; path: string }> {
  const configDir = input.configDir ?? DEFAULT_CONFIG_DIR;
  const repoRoot = input.repoRoot ?? REPO_ROOT;
  const evaluation = EvaluationSetSchema.parse(JSON.parse(decodeUtf8(await readFile(resolve(input.setPath)))));
  const [tuning, active] = await Promise.all([
    loadSimilarityEvaluationTuning(configDir),
    input.transport === undefined
      ? openSimilarityEvaluationServing({ configDir, repoRoot, ...(input.signal === undefined ? {} : { signal: input.signal }) })
        .then(({ runtime, client }) => ({ runtime, transport: createEvaluationChatTransport(client, runtime.timeoutMs) }))
      : loadOfflineSimilarityRuntime(configDir, { repoRoot }).then(runtime => ({ runtime, transport: input.transport! })),
  ]);
  validateEvaluationSetInputs(evaluation, { maxCases: tuning.max_cases });
  selectEvaluationSplitCases(evaluation, input.split);
  resolvePrivateEvaluationOutput(input.outputRoot, `run-${deriveEvaluationDocumentSha256(evaluation)}.json`, repoRoot);
  const host = HostFingerprintRowSchema.parse(JSON.parse(decodeUtf8(await readFile(resolve(input.hostPath)))));
  return captureSimilarityEvaluation({
    evaluation,
    split: input.split,
    runtime: active.runtime,
    host,
    gitSha: input.gitSha,
    outputRoot: input.outputRoot,
    repoRoot,
    transport: active.transport,
    ...(input.now ? { now: input.now } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.eventSink ? { eventSink: input.eventSink } : {}),
  });
}
