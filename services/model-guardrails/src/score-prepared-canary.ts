/** How does a prepared Council judge score one bounded chat reply before its deadline? */
import { z } from "zod";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import { readCouncilFile, measureBytes, PreparedWorkRefused } from "./read-prepared-canary-shard";
import { GUARDRAILS_JUDGE_ID } from "./declare-prepared-judge-contracts";
import type { PreparedJudgeStartup } from "./declare-prepared-judge-contracts";
import { decideJudgeReasoning } from "./decide-judge-reasoning";
import {
  FIRST_TOKEN_ALTERNATIVES, JudgeConfigSchema, SelfChecksSchema, judgeConstraint, marginOf, verdictOf,
} from "./judge-canaries";
import { GuardrailsModelFileSchema } from "./load-model-runtime";
import type { ModelTransport } from "./load-model-runtime";
import { readChatCompletion } from "./read-chat-completion";
import { isDeepStrictEqual } from "node:util";

const NativeDestinationSchema = z.string().url().refine(value => {
  const url = new URL(value);
  return url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname)
    && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash;
});
const MAX_SELF_CHECK_CASES = 24; // The Council judge configuration caps its calibration suite here.
const CouncilSelfChecksSchema = SelfChecksSchema.refine(({ cases }) =>
  cases.length <= MAX_SELF_CHECK_CASES && new Set(cases.map(check => check.id)).size === cases.length
  && new Set(cases.map(check => check.expected)).size === 3);
const EXCLUDED_SAMPLING = new Set(["max_tokens", "n_predict", "grammar", "response_format", "json_schema"]);
const FORBIDDEN_SAMPLING = new Set(["grammar_lazy", "grammar_triggers", "logit_bias", "ignore_eos", "samplers"]);

export async function loadPreparedJudgeConfig(root: string, startup: PreparedJudgeStartup) {
  const text = async (rel: string) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
    .decode(await readCouncilFile(root, `config/${rel}`));
  const judge = JudgeConfigSchema.parse(JSON.parse(await text(`judges/${GUARDRAILS_JUDGE_ID}.json`)));
  const { shards } = z.object({ shards: z.int().positive() }).parse(JSON.parse(await text("llm_council.json")));
  if (judge.lifecycle_status !== (startup.trial ? "paused" : "active") || !judge.runs_model
    || Math.min(shards, judge.shards) !== startup.identity.shards
    || judge.models_file !== startup.model.models_file
    || !isDeepStrictEqual(startup.model.server_overrides, judge.server_overrides)
    || !/^prompts\/[a-z0-9][a-z0-9._-]*\.txt$/.test(judge.prompt_file)
    || !/^judges\/[a-z0-9][a-z0-9._-]*\.json$/.test(judge.self_checks_file)) {
    throw new PreparedWorkRefused("Model or judge configuration differs from the admitted cell");
  }
  const preset = await readCouncilFile(root, `config/${judge.models_file}`);
  const model = GuardrailsModelFileSchema.parse(JSON.parse(preset.toString("utf8"))).summarizer;
  if (measureBytes(preset).sha256 !== startup.model.preset_sha256 || model.id !== startup.model.model_id
    || model.sha256 !== startup.model.weights_sha256 || model.declared_for !== model.sha256) {
    throw new PreparedWorkRefused("Model preset or weights differ from the admitted pin");
  }
  const rawSystem = await text(judge.prompt_file);
  const system = rawSystem.replace(/\r\n?/g, "\n");
  if (!system.trim()) throw new PreparedWorkRefused("The configured judge rubric is empty");
  const selfChecks = CouncilSelfChecksSchema.parse(JSON.parse(await text(judge.self_checks_file)));
  const app = z.object({ model_server: z.object({ base_url: NativeDestinationSchema }) })
    .parse(JSON.parse(await text("idhazh.json")));
  return { judge, model, system, selfChecks, origin: new URL(app.model_server.base_url).origin };
}
export type PreparedJudgeConfig = Awaited<ReturnType<typeof loadPreparedJudgeConfig>>;

export class JudgeDeadlineReached extends Error {}

export function createPreparedScorer(input: {
  config: PreparedJudgeConfig;
  signal: AbortSignal;
  deadline: number;
  transport: ModelTransport;
}) {
  const { judge, model, system, origin } = input.config;
  const timeout = Math.round(judge.request_timeout_minutes * 60_000);
  const now = () => performance.now();
  const checkTime = () => {
    input.signal.throwIfAborted();
    if (now() >= input.deadline) throw new JudgeDeadlineReached();
  };
  const send = async (body: Record<string, unknown>) => {
    checkTime();
    const left = Math.max(1, Math.ceil(input.deadline - now()));
    const limit = AbortSignal.timeout(Math.min(timeout, left));
    const signal = AbortSignal.any([input.signal, limit]);
    try {
      const reply = await input.transport(`${origin}/v1/chat/completions`, body, Math.min(timeout, left), signal);
      checkTime();
      signal.throwIfAborted();
      return reply;
    } catch (error) {
      input.signal.throwIfAborted();
      if (limit.aborted && left <= timeout) throw new JudgeDeadlineReached();
      throw error;
    }
  };
  const sampling = Object.fromEntries(Object.entries(model.sampling).filter(([name]) => !EXCLUDED_SAMPLING.has(name)));
  const effectiveServer = { ...model.server, ...judge.server_overrides };
  const { thinking: thinkingEnabled, budgetTokens } = decideJudgeReasoning({
    reasoning: judge.reasoning, presetThinks: model.thinking_close !== null, modelsFile: judge.models_file,
  });
  const controls = {
    model: model.id,
    max_tokens: judge.max_output_tokens,
    logprobs: true,
    top_logprobs: FIRST_TOKEN_ALTERNATIVES,
    post_sampling_probs: false,
    stream: false,
    cache_prompt: !Object.hasOwn(effectiveServer, "--no-cache-prompt"),
    ...judgeConstraint(thinkingEnabled),
  };
  if (Object.keys(sampling).some(name => ["prompt", "messages", "chat_template_kwargs"].includes(name)
    || Object.hasOwn(controls, name) || FORBIDDEN_SAMPLING.has(name))) {
    throw new Error("Selected sampling attempts to override a native judge control");
  }

  const reasoningFields = buildReasoningRequestFields({
    chatTemplateKwargs: model.chat_template_kwargs,
    thinking: thinkingEnabled,
    budgetTokens,
  });
  return {
    checkTime,
    async classify(user: string) {
      const started = now();
      const response = readChatCompletion(await send({
        ...sampling, temperature: judge.judge_temperature, ...controls,
        messages: [{ role: "system", content: system }, { role: "user", content: user }],
        ...reasoningFields,
      }));
      const seconds = (now() - started) / 1_000;
      let content = response.content;
      let reasoned = Boolean(response.reasoningContent);
      if (model.reasoning_delimiters !== null) {
        const [open, close] = model.reasoning_delimiters;
        let remaining = content.trimStart();
        while (remaining.startsWith(open)) {
          reasoned = true;
          const end = remaining.indexOf(close, open.length);
          remaining = end < 0 ? "" : remaining.slice(end + close.length).trimStart();
          content = remaining;
        }
      }
      const verdict = !thinkingEnabled && reasoned ? null : verdictOf(content, thinkingEnabled);
      return {
        verdict, margin: verdict === null || thinkingEnabled ? null : marginOf(response.alternatives),
        promptTokens: response.promptTokens ?? 0, generatedTokens: response.completionTokens ?? 0, seconds,
      };
    },
  };
}
