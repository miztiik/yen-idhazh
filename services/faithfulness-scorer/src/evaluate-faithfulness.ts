/** How does one admitted faithfulness evaluation score windows, reuse identical sources, and preserve partial outcomes? */
import { randomUUID } from "node:crypto";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { EVALUATE_VERSION } from "./declare-faithfulness-api";
import {
  createErrorDetail,
  EffectiveFaithfulnessSettingsSchema,
  EvaluateFaithfulnessRequestSchema,
  EvaluateFaithfulnessResultSchema,
  FAITHFULNESS_ERROR_POLICIES,
  projectRequestValidationError,
  ScoreSchema,
} from "./declare-faithfulness-evaluation";
import type {
  EffectiveFaithfulnessSettings,
  ErrorDetail,
  EvaluateFaithfulnessRequest,
  EvaluateFaithfulnessResult,
  FaithfulnessErrorCode,
  FaithfulnessModelIdentity,
  WindowDetail,
} from "./declare-faithfulness-evaluation";
import type { CallerRefusalCode } from "./guard-faithfulness-request";
import type { FaithfulnessSettings } from "./load-faithfulness-settings";
import {
  FaithfulnessEvaluationFailure,
  planFaithfulnessWindows,
} from "./plan-faithfulness-windows";
import type { WordWindow } from "./plan-faithfulness-windows";
import { readEvaluationJsonBody } from "./read-evaluation-body";
import type { FaithfulnessReservation, FaithfulnessSession } from "./run-faithfulness-session";
import { writeFaithfulnessEvent } from "./write-faithfulness-event";

export interface EvaluateFaithfulnessContext {
  request: Request;
  operation: OperationMetadata;
  session: FaithfulnessSession;
  settings: FaithfulnessSettings;
  modelIdentity: FaithfulnessModelIdentity;
  serviceInstanceId: string;
  pid: number;
  callerRefusal?: CallerRefusalCode | null;
  disableIdleTimeout?: () => void;
}

function resolveEffectiveSettings(
  request: EvaluateFaithfulnessRequest,
  settings: FaithfulnessSettings,
): EffectiveFaithfulnessSettings {
  const parsed = EffectiveFaithfulnessSettingsSchema.safeParse({
    chunk_words: request.chunk_words ?? settings.scoring.chunk_words,
    chunk_overlap_words: request.chunk_overlap_words ?? settings.scoring.chunk_overlap_words,
    hhem_full: request.hhem_full ?? settings.response.hhem_full,
    include_window_details: request.include_window_details ?? settings.response.include_window_details,
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0] === "chunk_words"
      ? "chunk_words"
      : "chunk_overlap_words";
    throw new FaithfulnessEvaluationFailure(
      createErrorDetail("INVALID_REQUEST", "request", { field }),
    );
  }
  if (parsed.data.hhem_full && request.full_source_text === undefined) {
    throw new FaithfulnessEvaluationFailure(
      createErrorDetail("INVALID_REQUEST", "request", { field: "full_source_text" }),
    );
  }
  return parsed.data;
}

async function scorePlannedComparison(input: {
  phase: "primary" | "full";
  plan: readonly WordWindow[];
  summaryText: string;
  reservation: FaithfulnessReservation;
  session: FaithfulnessSession;
  deadlineAt: number;
  signal: AbortSignal;
  targetDetails: WindowDetail[];
}): Promise<{ score: number; durationMs: number }> {
  const startedAt = performance.now();
  try {
    for (const window of input.plan) {
      if (input.signal.aborted) {
        throw new FaithfulnessEvaluationFailure(
          createErrorDetail(
            input.session.status === "stopping" ? "SERVICE_STOPPED" : "CLIENT_DISCONNECTED",
            input.phase,
            { windowIndex: window.index },
          ),
        );
      }
      const remainingMs = input.deadlineAt - performance.now();
      if (remainingMs <= 0) {
        throw new FaithfulnessEvaluationFailure(
          createErrorDetail("EVALUATION_TIMEOUT", input.phase, { windowIndex: window.index }),
        );
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      let rawScore: number;
      try {
        rawScore = await Promise.race([
          input.reservation.scoreWindow(window.text, input.summaryText),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(new FaithfulnessEvaluationFailure(
                createErrorDetail("EVALUATION_TIMEOUT", input.phase, { windowIndex: window.index }),
              ));
            }, remainingMs);
          }),
        ]);
      } catch (error) {
        if (error instanceof FaithfulnessEvaluationFailure) throw error;
        input.session.markFailed();
        throw new FaithfulnessEvaluationFailure(
          createErrorDetail("MODEL_SCORING_FAILED", input.phase, { windowIndex: window.index }),
        );
      } finally {
        clearTimeout(timer);
      }
      if (input.signal.aborted) {
        throw new FaithfulnessEvaluationFailure(
          createErrorDetail(
            input.session.status === "stopping" ? "SERVICE_STOPPED" : "CLIENT_DISCONNECTED",
            input.phase,
            { windowIndex: window.index },
          ),
        );
      }
      if (performance.now() >= input.deadlineAt) {
        throw new FaithfulnessEvaluationFailure(
          createErrorDetail("EVALUATION_TIMEOUT", input.phase, { windowIndex: window.index }),
        );
      }
      const validScore = ScoreSchema.safeParse(rawScore);
      if (!validScore.success) {
        input.session.markFailed();
        throw new FaithfulnessEvaluationFailure(
          createErrorDetail("INVALID_MODEL_OUTPUT", input.phase, {
            field: "score",
            windowIndex: window.index,
          }),
        );
      }
      input.targetDetails.push({
        index: window.index,
        start_word: window.start_word,
        end_word: window.end_word,
        score: validScore.data,
      });
    }
    const score = Math.max(...input.targetDetails.map(item => item.score));
    return { score, durationMs: Math.max(0, performance.now() - startedAt) };
  } catch (error) {
    throw Object.assign(error instanceof Error ? error : new Error("Scoring failed"), {
      measuredDurationMs: Math.max(0, performance.now() - startedAt),
    });
  }
}

export async function handleEvaluateFaithfulness(
  ctx: EvaluateFaithfulnessContext,
): Promise<Response> {
  const receivedAt = performance.now();
  const executionId = randomUUID();
  let requestId: string | null = null;
  let correlationId: string | null = null;
  let effective: EffectiveFaithfulnessSettings | null = null;
  let primaryPlan: readonly WordWindow[] | null = null;
  let fullPlan: readonly WordWindow[] | null = null;
  const primaryDetails: WindowDetail[] = [];
  const fullDetails: WindowDetail[] = [];
  let primaryScore: number | null = null;
  let fullScore: number | null = null;
  let fullReused = false;
  let queueWaitMs: number | null = null;
  let primaryMs: number | null = null;
  let fullMs: number | null = null;
  let observedModel: FaithfulnessModelIdentity | null = null;
  const errors: ErrorDetail[] = [];
  let reservation: FaithfulnessReservation | null = null;
  let disconnected = false;

  try {
    if (ctx.callerRefusal !== undefined && ctx.callerRefusal !== null) {
      throw new FaithfulnessEvaluationFailure(createErrorDetail(ctx.callerRefusal, "request"));
    }
    const reserved = ctx.session.reserve();
    if (typeof reserved === "string") {
      throw new FaithfulnessEvaluationFailure(
        createErrorDetail(reserved, reserved === "QUEUE_FULL" ? "queue" : "service"),
      );
    }
    reservation = reserved;

    const rawBody = await readEvaluationJsonBody(
      ctx.request,
      ctx.settings.execution.max_request_bytes,
      ctx.settings.execution.body_read_timeout_ms,
    );
    const parsedRequest = EvaluateFaithfulnessRequestSchema.safeParse(rawBody);
    if (!parsedRequest.success) {
      throw new FaithfulnessEvaluationFailure(projectRequestValidationError(parsedRequest.error));
    }
    const requestData = parsedRequest.data;
    requestId = requestData.request_id ?? randomUUID();
    correlationId = requestData.correlation_id ?? randomUUID();
    effective = resolveEffectiveSettings(requestData, ctx.settings);

    const maxWindows = ctx.settings.scoring.max_windows_per_comparison;
    primaryPlan = planFaithfulnessWindows(
      requestData.source_text,
      effective.chunk_words,
      effective.chunk_overlap_words,
      maxWindows,
    );
    if (effective.hhem_full) {
      fullPlan = requestData.source_text === requestData.full_source_text
        ? primaryPlan
        : planFaithfulnessWindows(
            requestData.full_source_text!,
            effective.chunk_words,
            effective.chunk_overlap_words,
            maxWindows,
          );
    }

    ctx.disableIdleTimeout?.();
    const acquired = await reservation.acquire(ctx.request.signal);
    if ("failed" in acquired) {
      if (ctx.request.signal.aborted && ctx.session.status !== "stopping") {
        disconnected = true;
      } else {
        throw new FaithfulnessEvaluationFailure(
          createErrorDetail(
            acquired.failed,
            acquired.failed === "QUEUE_TIMEOUT" ? "queue" : "service",
          ),
        );
      }
    } else {
      queueWaitMs = acquired.queueWaitMs;
      observedModel = ctx.modelIdentity;
      const deadlineAt = performance.now() + ctx.settings.execution.request_timeout_ms;

      try {
        const primaryOutcome = await scorePlannedComparison({
          phase: "primary",
          plan: primaryPlan,
          summaryText: requestData.summary_text,
          reservation,
          session: ctx.session,
          deadlineAt,
          signal: ctx.request.signal,
          targetDetails: primaryDetails,
        });
        primaryScore = primaryOutcome.score;
        primaryMs = primaryOutcome.durationMs;
      } catch (error) {
        if (error !== null && typeof error === "object" && "measuredDurationMs" in error) {
          primaryMs = Number((error as { measuredDurationMs: number }).measuredDurationMs);
        }
        throw error;
      }

      if (effective.hhem_full) {
        if (ctx.request.signal.aborted) {
          throw new FaithfulnessEvaluationFailure(
            createErrorDetail(
              ctx.session.status === "stopping" ? "SERVICE_STOPPED" : "CLIENT_DISCONNECTED",
              "full",
            ),
          );
        }
        if (performance.now() >= deadlineAt) {
          throw new FaithfulnessEvaluationFailure(createErrorDetail("EVALUATION_TIMEOUT", "full"));
        }
        if (requestData.source_text === requestData.full_source_text) {
          fullReused = true;
          fullScore = primaryScore;
        } else {
          try {
            const fullOutcome = await scorePlannedComparison({
              phase: "full",
              plan: fullPlan!,
              summaryText: requestData.summary_text,
              reservation,
              session: ctx.session,
              deadlineAt,
              signal: ctx.request.signal,
              targetDetails: fullDetails,
            });
            fullScore = fullOutcome.score;
            fullMs = fullOutcome.durationMs;
          } catch (error) {
            if (error !== null && typeof error === "object" && "measuredDurationMs" in error) {
              fullMs = Number((error as { measuredDurationMs: number }).measuredDurationMs);
            }
            throw error;
          }
        }
      }
    }
  } catch (error) {
    if (error instanceof FaithfulnessEvaluationFailure) {
      if (error.detail.code === "CLIENT_DISCONNECTED") {
        disconnected = true;
      } else {
        errors.push(error.detail);
      }
    } else {
      errors.push(createErrorDetail("INTERNAL_ERROR", "request"));
    }
  } finally {
    reservation?.release();
  }

  if (disconnected) {
    writeFaithfulnessEvent(
      "faithfulness-scorer.request",
      ctx.operation,
      { outcome: "cancelled", code: "CLIENT_DISCONNECTED" },
      EVALUATE_VERSION,
    );
    return new Response(null, { status: 499, headers: { "Cache-Control": "no-store" } });
  }

  const status: EvaluateFaithfulnessResult["status"] = errors.length === 0
    ? "complete"
    : primaryScore !== null
      ? "partial"
      : "failed";

  const result = EvaluateFaithfulnessResultSchema.parse({
    version: EVALUATE_VERSION,
    status,
    service_instance_id: ctx.serviceInstanceId,
    pid: ctx.pid,
    execution_id: executionId,
    request_id: requestId,
    correlation_id: correlationId,
    hhem: primaryScore,
    hhem_full: fullScore,
    hhem_delta: primaryScore !== null && fullScore !== null ? primaryScore - fullScore : null,
    effective_settings: effective,
    windows: {
      primary: primaryPlan !== null
        ? { planned: primaryPlan.length, scored: primaryDetails.length }
        : null,
      full: fullPlan !== null
        ? { planned: fullPlan.length, scored: fullReused ? 0 : fullDetails.length }
        : null,
      full_reused_primary: fullReused,
    },
    model: observedModel,
    timings_ms: {
      queue_wait: queueWaitMs,
      primary_scoring: primaryMs,
      full_scoring: fullMs,
      total: Math.max(0, performance.now() - receivedAt),
    },
    errors,
    ...(effective?.include_window_details
      ? {
          window_details: {
            primary: primaryDetails,
            full: fullPlan !== null
              ? (fullReused ? [...primaryDetails] : fullDetails)
              : null,
          },
        }
      : {}),
  });

  const firstCode: FaithfulnessErrorCode | undefined = errors[0]?.code;
  const httpStatus = firstCode === undefined
    ? 200
    : (FAITHFULNESS_ERROR_POLICIES[firstCode].httpStatus ?? 500);
  const retryAfter: Record<string, string> = errors.some(
    err => err.code === "QUEUE_FULL" || err.code === "QUEUE_TIMEOUT",
  )
    ? { "Retry-After": String(ctx.settings.queue.retry_after_seconds) }
    : {};

  writeFaithfulnessEvent(
    "faithfulness-scorer.request",
    ctx.operation,
    {
      outcome: status === "complete"
        ? "completed"
        : status === "partial"
          ? "partial"
          : httpStatus >= 500
            ? "failed"
            : "refused",
      ...(firstCode === undefined ? {} : { code: firstCode }),
    },
    EVALUATE_VERSION,
  );

  return Response.json(result, {
    status: httpStatus,
    headers: {
      "Cache-Control": "no-store",
      ...writeTraceContext(ctx.operation),
      ...retryAfter,
    },
  });
}
