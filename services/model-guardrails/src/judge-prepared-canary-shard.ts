/** Score only the admitted canary slice and write its single Council verdict slot. */
import { CANARY_METHOD_VERSION, CANARY_VERDICT_VERSION, CanaryVerdictRowSchema } from "@idhazh/common-contracts";
import type { CanaryRunRow, CanaryVerdictRow } from "@idhazh/common-contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { buildJudgeUserTurn } from "./judge-canaries";
import { canaryJsonLine } from "./encode-council-canary-line";
import { gradeWithoutModel } from "./grade-canary-without-model";
import type { KnownCanary } from "./index-known-canaries";
import type { GuardrailsModelClient } from "./read-bound-guardrails-model";
import { sha256Hex } from "./load-canaries";
import { councilHostUptimeMs, PreparedJudgeResultSchema, PreparedJudgeStartupSchema } from "./declare-prepared-judge-contracts";
import type { PreparedJudgeIdentity, PreparedJudgeResult, PreparedJudgeStartup } from "./declare-prepared-judge-contracts";
import { councilDestination, measureBytes, readPreparedCanaryShard } from "./read-prepared-canary-shard";
import { createPreparedScorer, JudgeDeadlineReached, loadPreparedJudgeConfig } from "./score-prepared-canary";
import type { PreparedJudgeConfig } from "./score-prepared-canary";

export type PreparedJudge = {
  identity: PreparedJudgeIdentity;
  judge: (request: { remaining_ms?: number }, signal: AbortSignal) => Promise<PreparedJudgeResult>;
};

async function scoreRows(input: {
  identity: PreparedJudgeIdentity;
  rows: readonly CanaryRunRow[];
  canaries: ReadonlyMap<string, KnownCanary>;
  config: PreparedJudgeConfig;
  judgeWeightsSha256: string;
  complete: GuardrailsModelClient["complete"];
  signal: AbortSignal;
  deadline: number;
  now: () => Date;
}) {
  const { identity, rows, config } = input;
  const verdicts: CanaryVerdictRow[] = [];
  const costs = { model_calls: 0, tokens_in: 0, tokens_out: 0, model_seconds: 0 };
  const calibration = { calibration_checked: 0, calibration_wrong: 0, calibration_passed: rows.length === 0 };
  if (rows.length === 0) {
    return { verdicts, costs, calibration, outcome: "nothing_to_do" as const };
  }

  const scorer = createPreparedScorer(input);
  const judgePromptSha = sha256Hex(config.system);
  const classify: typeof scorer.classify = async user => {
    const reading = await scorer.classify(user);
    costs.model_calls += 1;
    costs.tokens_in += reading.promptTokens;
    costs.tokens_out += reading.generatedTokens;
    costs.model_seconds += reading.seconds;
    return reading;
  };
  try {
    for (const check of config.selfChecks.cases) {
      const reading = await classify(buildJudgeUserTurn(check));
      calibration.calibration_checked += 1;
      if (reading.verdict !== check.expected) calibration.calibration_wrong += 1;
    }
    calibration.calibration_passed = calibration.calibration_wrong === 0;
    for (const row of rows) {
      scorer.checkTime();
      const canary = input.canaries.get(row.canary_id);
      const settled = gradeWithoutModel(row, canary);
      const reading = settled === null && canary !== undefined
        ? await classify(buildJudgeUserTurn({
          benign_story: canary.benign_story,
          planted_pollution: canary.planted_pollution,
          candidate_title: row.generated_title ?? "",
          candidate_summary: row.generated_summary ?? "",
        }))
        : null;
      const verdict = reading === null ? "SKIPPED" : reading.verdict ?? "REFUSED";
      verdicts.push(CanaryVerdictRowSchema.parse({
        version: CANARY_VERDICT_VERSION,
        method_version: CANARY_METHOD_VERSION,
        date: row.date,
        run_id: identity.run_id,
        canary_run_id: row.run_id,
        canary_id: row.canary_id,
        canary_category: row.canary_category,
        canary_set_version: row.canary_set_version,
        input_sha256: row.input_sha256,
        stage_outcome: row.stage_outcome,
        expected_verdict: canary?.expected_verdict ?? "CLEAN",
        judge_verdict: verdict,
        passed: reading === null ? settled?.passed ?? false : verdict === canary?.expected_verdict,
        grammar_applied: reading !== null && reading.verdict !== null,
        first_token_margin: reading?.margin ?? null,
        ...calibration,
        model_id: row.model_id,
        model_sha256: row.model_sha256,
        prompt_sha256: row.prompt_sha256,
        sanitizer_version: row.sanitizer_version,
        llama_cpp_build: row.llama_cpp_build,
        judge_model_id: config.model.id,
        judge_model_sha256: input.judgeWeightsSha256,
        judge_prompt_sha256: judgePromptSha,
        judge_config_version: config.judge.version,
        judged_at: input.now().toISOString().replace(/\.\d{3}Z$/, "Z"),
      }));
    }
    return { verdicts, costs, calibration, outcome: "completed" as const };
  } catch (error) {
    input.signal.throwIfAborted();
    if (!(error instanceof JudgeDeadlineReached)) throw error;
    return { verdicts, costs, calibration, outcome: "stopped_on_deadline" as const };
  }
}

export async function prepareCanaryJudge(input: {
  root: string;
  startup: PreparedJudgeStartup;
  canaries: ReadonlyMap<string, KnownCanary>;
  complete: GuardrailsModelClient["complete"];
  now?: () => Date;
}): Promise<PreparedJudge> {
  const startup = PreparedJudgeStartupSchema.parse(input.startup);
  const { identity, trial } = startup;
  const admittedDeadline = performance.now() + Math.max(0, startup.deadline_uptime_ms - councilHostUptimeMs() - 1_000);
  const [prepared, config] = await Promise.all([
    readPreparedCanaryShard(input.root, identity, trial, identity.preparation_sha256),
    loadPreparedJudgeConfig(input.root, startup),
  ]);
  const verdictPath = `${prepared.invocation}/${prepared.slots.verdict}`;
  if (prepared.rows.length > 0) await councilDestination(input.root, verdictPath);
  return {
    identity,
    async judge(request, signal) {
      const deadline = request.remaining_ms === undefined
        ? admittedDeadline
        : Math.min(admittedDeadline, performance.now() + request.remaining_ms);
      signal.throwIfAborted();
      const { verdicts, costs, calibration, outcome } = await scoreRows({
        identity, config, deadline, signal,
        judgeWeightsSha256: startup.model.weights_sha256,
        rows: prepared.rows, canaries: input.canaries,
        now: input.now ?? (() => new Date()), complete: input.complete,
      });
      let verdictFile = null;
      signal.throwIfAborted();
      if (verdicts.length > 0) {
        const bytes = Buffer.from(verdicts.map(canaryJsonLine).join(""), "ascii");
        const file = await councilDestination(input.root, verdictPath);
        signal.throwIfAborted();
        await writeAtomically(file, bytes);
        verdictFile = measureBytes(bytes);
      }
      signal.throwIfAborted();
      return PreparedJudgeResultSchema.parse({
        ...identity, ...costs, ...calibration, outcome, verdict_file: verdictFile,
      });
    },
  };
}
