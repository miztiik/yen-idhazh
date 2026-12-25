/** Publish bounded planner progress events without work batches or article bodies. */
import {
  createCloudEvent, ExtractionQualitySchema, ExtractionSignalSchema, FEED_INGEST_EVENT_VERSION,
  FeedIngestEventDataSchema, FeedIngestEventSchema, NetworkFailureDetailsSchema,
  ArticleFailureDiagnosticSchema, isArticleFailureDiagnostic, PLANNER_PROGRESS_DETAIL_LIMITS,
  PlannerFailureReadSchema, PLANNER_WORKFLOW_FAILURE_VERSION, PlannerWorkflowFailureDataSchema,
} from "@idhazh/common-contracts";
import { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";
import { z } from "zod";
import type { FeedIngestEvent, FeedIngestEventData, NetworkFailureDetails, OperationMetadata } from "@idhazh/common-contracts";
import { diagnosticUrl } from "./diagnostic-url";
import type { RunContext } from "../resolve-run-context";
import { operationMetadata } from "../api/operation-context";

export function writeJsonLine(record: unknown): void { console.error(recordEventLine(record)); }
const DETAIL_LIMITS = PLANNER_PROGRESS_DETAIL_LIMITS;
const SENSITIVE_DETAIL_KEY = /^(?:article_text|body|policy|headers?|authorization|cookie|secret|token|url|.*_(?:body|text|policy|headers?|authorization|cookie|secret|token|url))$/i;
const QualityRejectionSchema = z.strictObject({
  failure_code: ExtractionSignalSchema,
  source_word_count: ExtractionQualitySchema.shape.source_word_count,
  word_count: ExtractionQualitySchema.shape.word_count,
});
type ComplianceViolation = Readonly<{ code: string; path: string }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasQualityRejection(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.quality_rejection)) return false;
  return QualityRejectionSchema.safeParse(value.quality_rejection).success;
}

export function prepareProgressEvent(
  raw: unknown, requiredDetails: readonly string[] = [], failureArticleUrl?: string,
  failureFeedUrls?: Readonly<{ requested: string; final_attempted: string | null }>,
  failureEvidence?: NetworkFailureDetails,
): FeedIngestEvent {
  if (!isRecord(raw)) throw new TypeError("Progress event must be an object");
  const { data: rawData, ...envelope } = raw;
  if (!isRecord(rawData)) throw new TypeError("Progress data must be an object");
  const { details: rawDetails, ...payload } = rawData;
  const base = FeedIngestEventDataSchema.omit({ details: true }).parse(payload);
  const carrier = FeedIngestEventSchema.parse({ ...envelope, data: { ...base, details: {} } });
  const violations = new Map<string, ComplianceViolation>();
  const addViolation = (code: string, path: string) => violations.set(`${code}:${path}`, { code, path });
  const terminal = isArticleFailureDiagnostic(raw);
  if (terminal) {
    const diagnostic = ArticleFailureDiagnosticSchema.safeParse(raw);
    if (diagnostic.success) return diagnostic.data;
    addViolation("invalid_article_diagnostic", "details");
  }
  const ancestors = new WeakSet<object>();
  let entries = 0;
  const qualityEvent = base.operation === "quality" && base.phase === "failed";
  const hasQualityPayload = isRecord(rawDetails) && Object.hasOwn(rawDetails, "quality_rejection");
  const qualityPayload = isRecord(rawDetails) && hasQualityPayload
    ? QualityRejectionSchema.safeParse(rawDetails.quality_rejection) : null;
  let detailsInput = terminal ? { stage: "harvest-feeds" } : rawDetails;
  if (!terminal && ((qualityEvent && qualityPayload?.success !== true)
    || (!qualityEvent && hasQualityPayload))) {
    addViolation("invalid_quality_rejection", "details.quality_rejection");
    if (isRecord(rawDetails)) {
      const cleanable = { ...rawDetails };
      delete cleanable.quality_rejection;
      detailsInput = cleanable;
    }
  }

  function clean(value: unknown, depth: number): unknown {
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number") {
      if (Number.isFinite(value)) return value;
      addViolation("invalid_detail_value", "details");
      return undefined;
    }
    if (typeof value === "string") {
      if (value.length <= DETAIL_LIMITS.stringLength && !/https?:\/\//i.test(value)) return value;
      addViolation("invalid_detail_value", "details");
      return undefined;
    }
    if (typeof value !== "object" || value === null || depth >= DETAIL_LIMITS.depth) {
      addViolation("invalid_detail_value", "details");
      return undefined;
    }
    if (ancestors.has(value)) {
      addViolation("invalid_detail_value", "details");
      return undefined;
    }
    ancestors.add(value);
    if (Array.isArray(value)) {
      if (entries + value.length > DETAIL_LIMITS.entries) {
        addViolation("details_too_large", "details");
        ancestors.delete(value);
        return undefined;
      }
      entries += value.length;
      const result = value.map(item => clean(item, depth + 1));
      ancestors.delete(value);
      return result.every(item => item !== undefined) ? result : undefined;
    }
    if (!isRecord(value)) {
      addViolation("invalid_detail_value", "details");
      ancestors.delete(value);
      return undefined;
    }
    const keys = Object.keys(value);
    if (entries + keys.length > DETAIL_LIMITS.entries) {
      addViolation("details_too_large", "details");
      ancestors.delete(value);
      return undefined;
    }
    entries += keys.length;
    const result: Record<string, unknown> = {};
    for (const key of keys) {
      if (key === "_compliance" || key === "workflow_failure") {
        addViolation("reserved_publisher_field", "details");
        continue;
      }
      if (key.length > 128 || SENSITIVE_DETAIL_KEY.test(key)) {
        addViolation("unsafe_detail_key", "details");
        continue;
      }
      const child = clean(value[key], depth + 1);
      if (child !== undefined) result[key] = child;
    }
    ancestors.delete(value);
    return result;
  }

  let details: Record<string, unknown> = {};
  if (!isRecord(detailsInput)) addViolation("details_must_be_object", "details");
  else {
    const cleaned = clean(detailsInput, 0);
    if (isRecord(cleaned)) details = cleaned;
  }
  for (const key of requiredDetails) {
    if (!Object.hasOwn(details, key)) addViolation("required_detail_missing", `details.${key}`);
  }
  if (!terminal && failureArticleUrl !== undefined) {
    const url = diagnosticUrl(failureArticleUrl);
    const qualityRejection = qualityEvent && hasQualityRejection(rawDetails);
    if (((base.phase === "failed" && (base.operation === "fetch" || base.operation === "parse")) || qualityRejection)
      && url !== undefined) {
      details.article_url = url;
    } else addViolation("unsafe_article_url", "details.article_url");
  }
  if (!terminal && failureFeedUrls !== undefined) {
    const requested = diagnosticUrl(failureFeedUrls.requested);
    if (base.phase === "failed" && (base.operation === "fetch" || base.operation === "parse")
      && rawDetails !== null && isRecord(rawDetails) && rawDetails.document_kind === "feed" && requested !== undefined) {
      details.requested_feed_url = requested;
      if (failureFeedUrls.final_attempted === null) details.final_attempted_feed_url = null;
      else {
        const attempted = diagnosticUrl(failureFeedUrls.final_attempted);
        if (attempted !== undefined) details.final_attempted_feed_url = attempted;
        else addViolation("unsafe_feed_url", "details.final_attempted_feed_url");
      }
    } else addViolation("unsafe_feed_url", "details.requested_feed_url");
  }
  let serialized = JSON.stringify(details);
  if (Buffer.byteLength(serialized, "utf8") > DETAIL_LIMITS.bytes) {
    details = {};
    addViolation("details_too_large", "details");
    serialized = JSON.stringify(details);
  }
  if (violations.size > 0) {
    details._compliance = { status: "NON_COMPLIANT", violations: [...violations.values()] };
    serialized = JSON.stringify(details);
    if (Buffer.byteLength(serialized, "utf8") > DETAIL_LIMITS.bytes) {
      details = { _compliance: { status: "NON_COMPLIANT", violations: [
        { code: "details_too_large", path: "details" },
      ] } };
    }
  }
  if (!terminal && failureEvidence !== undefined) {
    if (base.phase !== "failed" || !["fetch", "parse", "request-attempt"].includes(base.operation)) {
      throw new TypeError("Network failure evidence requires a failed document or request attempt");
    }
    const evidence = NetworkFailureDetailsSchema.parse(failureEvidence);
    const safe = (url: string | null) => url === null ? null : diagnosticUrl(url) ?? null;
    details.network_failure = { ...evidence,
      requested_url: safe(evidence.requested_url), final_attempted_url: safe(evidence.final_attempted_url),
      failed_url: safe(evidence.failed_url),
      attempt: evidence.attempt === null ? null : { ...evidence.attempt, request_url: safe(evidence.attempt.request_url) },
    };
  }
  return FeedIngestEventSchema.parse({ ...carrier, data: { ...base, details } });
}

function projectWorkflowFailure(data: FeedIngestEventData, attempt: number, evidence?: NetworkFailureDetails) {
  const { details, operation, run_id } = data;
  const base = { version: PLANNER_WORKFLOW_FAILURE_VERSION, run_id, attempt, operation };
  const document = {
    document_kind: details.document_kind, document_id: details.document_id, candidate_id: details.candidate_id,
    feed_id: details.feed_id, publisher_id: details.publisher_id,
  };
  const target = { destination_domain: details.destination_domain, http_status: evidence?.http_status ?? null };
  const cooldown = { source_cooldown: details.source_cooldown ?? null };
  if (operation === "request-attempt") {
    const request = evidence?.attempt;
    if (request?.phase !== "target") return undefined;
    return {
      ...base, ...document, ...target, ...cooldown, kind: "failed-dispatch", cause: request.failure,
      sequence: request.sequence, retry: request.retry, error_code: request.error_code,
    };
  }
  if (details.scope === "document") {
    if (details.failure_code === "ARTICLE_EXCLUDED") {
      return { ...base, ...document, kind: "policy-refusal", cause: details.policy_reason };
    }
    return {
      ...base, ...document, kind: "document-failure",
      cause: operation === "quality" && isRecord(details.quality_rejection)
        ? details.quality_rejection.failure_code : details.failure_code ?? null,
      ...(operation === "fetch" ? { ...target, ...cooldown, error_code: details.error_code } : {}),
    };
  }
  if (operation === "history") {
    const identity = isRecord(details.identity) ? details.identity : undefined;
    return {
      ...base, kind: "history-gap", scope: details.source, check: details.failed_check, cause: details.reason,
      ledger: details.ledger ?? null, day: details.day ?? null, use: details.use ?? null,
      feed_id: details.feed_id ?? identity?.feed_id ?? null, endpoint_key: identity?.endpoint_key ?? null,
    };
  }
  const failure = details.failure == null ? null : PlannerFailureReadSchema.safeParse(details.failure);
  if (failure?.success === false) return undefined;
  return {
    ...base, kind: "stage-failure", scope: details.scope ?? null, code: details.failure_code,
    cause: failure?.data.safe_cause ?? null, cause_operation: failure?.data.operation ?? null,
    system_code: failure?.data.system_code ?? null,
  };
}

export function createStageLogger(
  context: Pick<RunContext, "run_id"> & OperationMetadata & { writer?: Pick<RunContext["writer"], "attempt"> },
  source: string,
  write: (event: FeedIngestEvent) => void = writeJsonLine,
) {
  return (operation: FeedIngestEventData["operation"], phase: FeedIngestEventData["phase"],
    details: Record<string, unknown> = {}, requiredDetails: readonly string[] = [], failureArticleUrl?: string,
    failureFeedUrls?: Readonly<{ requested: string; final_attempted: string | null }>, failureEvidence?: NetworkFailureDetails,
    operationContext?: OperationMetadata) => {
    const event = createCloudEvent({
      source, type: "planner.progress", context: operationMetadata(operationContext ?? context),
      data: { version: FEED_INGEST_EVENT_VERSION, run_id: context.run_id, operation, phase, details: {} },
      parseData: value => FeedIngestEventDataSchema.parse(value),
    });
    const progress = prepareProgressEvent({ ...event, data: { ...event.data, details } },
      requiredDetails, failureArticleUrl, failureFeedUrls, failureEvidence);
    if (phase === "failed" && context.writer !== undefined && !isArticleFailureDiagnostic(progress)) {
      const failure = PlannerWorkflowFailureDataSchema.safeParse(
        projectWorkflowFailure(progress.data, context.writer.attempt, failureEvidence),
      );
      if (failure.success) {
        write({ ...progress, data: { ...progress.data, details: { ...progress.data.details, workflow_failure: failure.data } } });
        return;
      }
      // An untyped failed progress line is refused visibly by the workflow relay.
    }
    write(progress);
  };
}
export type StageLogger = ReturnType<typeof createStageLogger>;
