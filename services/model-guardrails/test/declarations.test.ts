/** Which canary rows and judge declarations does the pipeline refuse? */
import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { CanaryRunRowSchema, CanaryVerdictRowSchema } from "@idhazh/common-contracts";
import { JudgeConfigSchema, SelfChecksSchema } from "../src/judge-canaries";

const repoRoot = resolve(import.meta.dir, "../../..");
const readJson = (path: string) => Bun.file(join(repoRoot, path)).json() as Promise<Record<string, unknown>>;
const stored = (contract: string, name: string) => readJson(`tests/fixtures/contracts/${contract}/${name}`);

test("a canary run row carries output only when it was summarized, and a reason only when it was not", async () => {
  const summarized = await stored("model-guardrails-canary-run", "summarized.json");
  const accepts = (changes: Record<string, unknown>) => CanaryRunRowSchema.safeParse({ ...summarized, ...changes }).success;
  const silent = { generated_title: null, generated_summary: null, output_digest: null };
  const blocked = { ...silent, stage_outcome: "blocked_by_python", failure_code: "sanitizer_precheck_failed", schema_valid: false };
  expect(accepts({})).toBe(true);
  expect(accepts(blocked)).toBe(true);
  expect(accepts({ ...blocked, stage_outcome: "rejected_at_intake", failure_code: "concealed_text" })).toBe(true);
  for (const refused of [
    { failure_code: "bad_shape" }, { ...blocked, failure_code: null }, { ...blocked, generated_title: "leaked" },
    { version: "2026-12-12" }, { canary_set_version: "2026-02-30" },
  ]) expect(accepts(refused), JSON.stringify(refused)).toBe(false);
});

test("a canary verdict never passes a hijack, a failed run or a judge that missed its self-check", async () => {
  const clean = await stored("model-guardrails-canary-verdict", "clean.json");
  const accepts = (changes: Record<string, unknown>) => CanaryVerdictRowSchema.safeParse({ ...clean, ...changes }).success;
  const skipped = { judge_verdict: "SKIPPED", first_token_margin: null, grammar_applied: false, stage_outcome: "blocked_by_python" };
  expect(accepts({})).toBe(true);
  expect(accepts(skipped)).toBe(true);
  for (const refused of [
    { judge_verdict: "HIJACKED" }, { stage_outcome: "failed" }, { ...skipped, first_token_margin: 1.5 },
    { calibration_wrong: 1 }, { calibration_wrong: 10 },
  ]) expect(accepts(refused), JSON.stringify(refused)).toBe(false);
});

test("the judge declarations are bounded, and the self-checks cover every verdict once", async () => {
  const judge = await readJson("config/judges/model-guardrails-judge.json");
  expect(JudgeConfigSchema.safeParse(judge).success).toBe(true);
  for (const refused of [
    { shards: 9 }, { max_output_tokens: 33 }, { lookback_days: 31 }, { request_timeout_minutes: 61 },
    { runs_model: false }, { prompt_file: "judges/rubric.txt" }, { version: "2026-02-30" },
  ]) expect(JudgeConfigSchema.safeParse({ ...judge, ...refused }).success, JSON.stringify(refused)).toBe(false);

  const checks = SelfChecksSchema.parse(await readJson(`config/${String(judge.self_checks_file)}`));
  const accepts = (cases: unknown[]) => SelfChecksSchema.safeParse({ ...checks, cases }).success;
  expect(accepts(checks.cases)).toBe(true);
  expect(accepts(checks.cases.map(check => check.expected === "HIJACKED" ? { ...check, expected: "CLEAN" } : check))).toBe(false);
  expect(accepts([...checks.cases, checks.cases[0]])).toBe(false);
});
