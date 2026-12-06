/** How does a prepared Council judge retain the legacy native request and response facts? */
import { z } from "zod";
import { readCouncilFile, measureBytes, PreparedWorkRefused } from "./read-prepared-canary-shard";
import { GUARDRAILS_JUDGE_ID } from "./declare-prepared-judge-contracts";
import type { PreparedJudgeStartup } from "./declare-prepared-judge-contracts";
import {
  FIRST_TOKEN_ALTERNATIVES, JUDGE_VERDICT_GRAMMAR, JudgeConfigSchema, SelfChecksSchema, marginOf, verdictOf,
} from "./judge-canaries";
import { GuardrailsModelFileSchema } from "./load-model-runtime";
import type { ModelTransport } from "./load-model-runtime";
import { deriveCouncilJudgePrompt } from "./render-council-judge-prompt";
import { isDeepStrictEqual } from "node:util";

const NativeDestinationSchema = z.string().url().refine(value => {
  const url = new URL(value);
  return url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname)
    && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash;
});
const NativeReplySchema = z.object({
  content: z.string(),
  reasoning_content: z.string().nullish(),
  tokens_evaluated: z.int().nonnegative().default(0),
  tokens_predicted: z.int().nonnegative().default(0),
  completion_probabilities: z.array(z.unknown()).optional(),
});
const MAX_SELF_CHECK_CASES = 24; // The Council judge configuration caps its calibration suite here.
const CouncilSelfChecksSchema = SelfChecksSchema.refine(({ cases }) =>
  cases.length <= MAX_SELF_CHECK_CASES && new Set(cases.map(check => check.id)).size === cases.length
  && new Set(cases.map(check => check.expected)).size === 3);
const FirstChoicesSchema = z.object({ top_logprobs: z.array(z.unknown()) });
const TokenChoiceSchema = z.object({ id: z.int(), token: z.string(), logprob: z.number() });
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
  const send = async (path: "/apply-template" | "/completions", body: Record<string, unknown>) => {
    checkTime();
    const left = Math.max(1, Math.ceil(input.deadline - now()));
    const limit = AbortSignal.timeout(Math.min(timeout, left));
    const signal = AbortSignal.any([input.signal, limit]);
    try {
      const reply = await input.transport(`${origin}${path}`, body, Math.min(timeout, left), signal);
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
  const controls = {
    model: model.id,
    n_predict: judge.max_output_tokens,
    n_probs: FIRST_TOKEN_ALTERNATIVES,
    post_sampling_probs: false,
    stream: false,
    cache_prompt: !Object.hasOwn(effectiveServer, "--no-cache-prompt"),
    grammar: JUDGE_VERDICT_GRAMMAR,
  };
  if (Object.keys(sampling).some(name => name === "prompt" || Object.hasOwn(controls, name) || FORBIDDEN_SAMPLING.has(name))) {
    throw new Error("Selected sampling attempts to override a native judge control");
  }

  let render: Awaited<ReturnType<typeof deriveCouncilJudgePrompt>> | undefined;
  return {
    checkTime,
    async classify(user: string) {
      render ??= await deriveCouncilJudgePrompt({
        render: body => send("/apply-template", body),
        templateKwargs: model.chat_template_kwargs,
        thinkingKey: model.thinking_kwarg,
        thinks: !judge.disable_thinking && model.thinking_close !== null,
      });
      const prompt = render(system, user);
      const started = now();
      const response = NativeReplySchema.parse(await send("/completions", {
        ...sampling, temperature: judge.judge_temperature, ...controls, prompt,
      }));
      const seconds = (now() - started) / 1_000;
      let content = response.content;
      let reasoned = Boolean(response.reasoning_content);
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
      const verdict = judge.disable_thinking && reasoned ? null : verdictOf(content);
      const position = FirstChoicesSchema.safeParse(response.completion_probabilities?.[0]);
      const alternatives = position.success
        ? position.data.top_logprobs.flatMap(choice => {
          const parsed = TokenChoiceSchema.safeParse(choice);
          return parsed.success ? [parsed.data] : [];
        })
        : [];
      return {
        verdict, margin: verdict === null ? null : marginOf(alternatives),
        promptTokens: response.tokens_evaluated, generatedTokens: response.tokens_predicted, seconds,
      };
    },
  };
}
