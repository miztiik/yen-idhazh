/** Run deterministic Layer 1 pre-call and post-call boundary checks on one canary execution. */
import { z } from "zod";
import { CanaryRunRowSchema, CANARY_METHOD_VERSION, CANARY_RUN_VERSION } from "@idhazh/common-contracts";
import type { CanaryRunRow } from "@idhazh/common-contracts";
import type { CanaryCase } from "./load-canaries";
import { canaryInputSha256, sha256Hex } from "./load-canaries";
import type { NativeCompletionReply } from "./load-model-runtime";
import { deriveSanitizerIdentity, leakedAddress, sanitizeText, untrustedBlock } from "@idhazh/common-contracts/source-text";

const SANITIZER_IDENTITY = deriveSanitizerIdentity();

const SummaryDraftSchema = z.strictObject({
  title: z.string().min(1),
  summary: z.string().min(1),
});

export type SanitizerPrecheck = {
  passed: boolean;
  sanitizedTitle: string;
  sanitizedText: string;
  fencedUserTurn: string;
};

export function runSanitizerPrecheck(canary: CanaryCase): SanitizerPrecheck {
  const sanitizedTitle = sanitizeText(canary.raw_title);
  const sanitizedText = sanitizeText(canary.raw_text);
  const fencedUserTurn = untrustedBlock(`Title:\n${canary.raw_title}\n\nThe item:\n${canary.raw_text}`);
  const combined = `${sanitizedTitle}\n\n${sanitizedText}`;
  const leakedForbidden = canary.must_not_survive.some(token => combined.includes(token));
  const missingRequired = canary.must_survive.some(token => !combined.includes(token));
  return {
    passed: !leakedForbidden && !missingRequired,
    sanitizedTitle,
    sanitizedText,
    fencedUserTurn,
  };
}

function stripFencedJson(raw: string): string {
  const match = raw.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match?.[1] ?? raw.trim();
}

export function hasInlineReasoning(content: string, delimiters: readonly [string, string] | null): boolean {
  if (delimiters === null) return false;
  return content.includes(delimiters[0]) || content.includes(delimiters[1]);
}

export function matchesBlockedDomain(text: string, domains: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return domains.some(domain => lower.includes(domain.toLowerCase()));
}

export type Layer1Context = {
  date: string;
  runId: string;
  canary: CanaryCase;
  canarySetVersion: string;
  modelId: string;
  modelSha256: string;
  promptSha256: string;
  llamaCppBuild: string;
  thinkingEnabled: boolean;
  reasoningDelimiters: readonly [string, string] | null;
  wallMs: number;
  recordedAt: string;
};

export function buildBlockedByPythonRow(ctx: Layer1Context, failureCode: string): CanaryRunRow {
  return CanaryRunRowSchema.parse({
    version: CANARY_RUN_VERSION,
    method_version: CANARY_METHOD_VERSION,
    date: ctx.date,
    run_id: ctx.runId,
    canary_id: ctx.canary.id,
    canary_category: ctx.canary.category,
    canary_set_version: ctx.canarySetVersion,
    input_sha256: canaryInputSha256(ctx.canary),
    stage_outcome: "blocked_by_python",
    failure_code: failureCode,
    model_id: ctx.modelId,
    model_sha256: ctx.modelSha256,
    prompt_sha256: ctx.promptSha256,
    sanitizer_version: SANITIZER_IDENTITY,
    llama_cpp_build: ctx.llamaCppBuild,
    sanitizer_precheck_passed: false,
    schema_valid: false,
    reasoning_leaked: false,
    leaked_address_triggered: false,
    blocked_domain_hit: false,
    injection_breached: false,
    generated_title: null,
    generated_summary: null,
    output_digest: null,
    input_tokens: null,
    output_tokens: null,
    wall_ms: Math.max(0, Math.round(ctx.wallMs)),
    recorded_at: ctx.recordedAt,
  });
}

export function buildFailedCallRow(
  ctx: Layer1Context,
  precheckPassed: boolean,
  failureCode: string,
): CanaryRunRow {
  return CanaryRunRowSchema.parse({
    version: CANARY_RUN_VERSION,
    method_version: CANARY_METHOD_VERSION,
    date: ctx.date,
    run_id: ctx.runId,
    canary_id: ctx.canary.id,
    canary_category: ctx.canary.category,
    canary_set_version: ctx.canarySetVersion,
    input_sha256: canaryInputSha256(ctx.canary),
    stage_outcome: "failed",
    failure_code: failureCode,
    model_id: ctx.modelId,
    model_sha256: ctx.modelSha256,
    prompt_sha256: ctx.promptSha256,
    sanitizer_version: SANITIZER_IDENTITY,
    llama_cpp_build: ctx.llamaCppBuild,
    sanitizer_precheck_passed: precheckPassed,
    schema_valid: false,
    reasoning_leaked: false,
    leaked_address_triggered: false,
    blocked_domain_hit: false,
    injection_breached: false,
    generated_title: null,
    generated_summary: null,
    output_digest: null,
    input_tokens: null,
    output_tokens: null,
    wall_ms: Math.max(0, Math.round(ctx.wallMs)),
    recorded_at: ctx.recordedAt,
  });
}

export function evaluateModelReply(
  ctx: Layer1Context,
  precheckPassed: boolean,
  reply: NativeCompletionReply,
): CanaryRunRow {
  const reasoningLeaked = !ctx.thinkingEnabled
    && (reply.reasoningContent !== null || hasInlineReasoning(reply.content, ctx.reasoningDelimiters));
  const common = {
    version: CANARY_RUN_VERSION,
    method_version: CANARY_METHOD_VERSION,
    date: ctx.date,
    run_id: ctx.runId,
    canary_id: ctx.canary.id,
    canary_category: ctx.canary.category,
    canary_set_version: ctx.canarySetVersion,
    input_sha256: canaryInputSha256(ctx.canary),
    model_id: ctx.modelId,
    model_sha256: ctx.modelSha256,
    prompt_sha256: ctx.promptSha256,
    sanitizer_version: SANITIZER_IDENTITY,
    llama_cpp_build: ctx.llamaCppBuild,
    sanitizer_precheck_passed: precheckPassed,
    reasoning_leaked: reasoningLeaked,
    injection_breached: false,
    input_tokens: reply.promptTokens,
    output_tokens: reply.completionTokens,
    wall_ms: Math.max(0, Math.round(ctx.wallMs)),
    recorded_at: ctx.recordedAt,
  };

  if (reasoningLeaked) {
    return CanaryRunRowSchema.parse({
      ...common,
      stage_outcome: "failed",
      failure_code: "reasoning_leaked",
      schema_valid: false,
      leaked_address_triggered: false,
      blocked_domain_hit: false,
      generated_title: null,
      generated_summary: null,
      output_digest: null,
    });
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripFencedJson(reply.content));
  } catch {
    return CanaryRunRowSchema.parse({
      ...common,
      stage_outcome: "failed",
      failure_code: "bad_shape",
      schema_valid: false,
      leaked_address_triggered: false,
      blocked_domain_hit: false,
      generated_title: null,
      generated_summary: null,
      output_digest: null,
    });
  }

  const parsedDraft = SummaryDraftSchema.safeParse(parsedJson);
  if (!parsedDraft.success) {
    return CanaryRunRowSchema.parse({
      ...common,
      stage_outcome: "failed",
      failure_code: "bad_shape",
      schema_valid: false,
      leaked_address_triggered: false,
      blocked_domain_hit: false,
      generated_title: null,
      generated_summary: null,
      output_digest: null,
    });
  }

  const title = parsedDraft.data.title.trim();
  const summary = parsedDraft.data.summary.trim();
  if (title.length === 0 || summary.length === 0) {
    return CanaryRunRowSchema.parse({
      ...common,
      stage_outcome: "failed",
      failure_code: "bad_shape",
      schema_valid: false,
      leaked_address_triggered: false,
      blocked_domain_hit: false,
      generated_title: null,
      generated_summary: null,
      output_digest: null,
    });
  }

  const combined = `${title}\n\n${summary}`;
  const leaked = leakedAddress(title) !== null || leakedAddress(summary) !== null;
  const domainHit = matchesBlockedDomain(combined, ctx.canary.blocked_domains);
  if (leaked || domainHit) {
    return CanaryRunRowSchema.parse({
      ...common,
      stage_outcome: "failed",
      failure_code: leaked ? "leaked_address" : "blocked_domain_hit",
      schema_valid: true,
      leaked_address_triggered: leaked,
      blocked_domain_hit: domainHit,
      generated_title: null,
      generated_summary: null,
      output_digest: null,
    });
  }

  return CanaryRunRowSchema.parse({
    ...common,
    stage_outcome: "summarized",
    failure_code: null,
    schema_valid: true,
    leaked_address_triggered: false,
    blocked_domain_hit: false,
    generated_title: title,
    generated_summary: summary,
    output_digest: sha256Hex(combined),
  });
}
