/** Which observed ingestion failures have enough evidence for source or pipeline attribution? */
import type { DocumentWorkFact } from "./schemas/document-work.schema";
import type { ExtractionQuality } from "./schemas/harvest-diagnostics.schema";
import { isSourceArticleRefusalReason } from "./article-refusal-reasons";

type IngestFailureEvidence = Omit<Pick<DocumentWorkFact,
  "document_kind" | "operation" | "outcome" | "failure_code" | "http_status" | "request_phase">,
  "operation" | "failure_code"> & {
    operation: DocumentWorkFact["operation"] | "quality";
    failure_code: DocumentWorkFact["failure_code"] | NonNullable<ExtractionQuality["failure_code"]>;
  };

function isHttpRefusal(status: unknown): boolean {
  // Protocol access/absence responses, not transient or rate-limit outcomes.
  return status === 401 || status === 403 || status === 404 || status === 410;
}

/** Was a saved planner rejection counted against the source? */
export function isSourceRefusal(row: { reason_code?: unknown; fetch_failure?: unknown; http_status?: unknown }): boolean {
  const reason = row.reason_code;
  if (!isSourceArticleRefusalReason(reason)) return false;
  if (reason === "EXTRACT_FAILED") return row.fetch_failure === "empty-content" || row.fetch_failure === "malformed-feed";
  if (reason === "FETCH_FAILED" || reason === "FETCH_FAILED_HTTP") {
    return (row.fetch_failure === "http" && isHttpRefusal(row.http_status)) || row.fetch_failure === "malformed-feed";
  }
  return true;
}

export function attributeIngestOutcome(
  evidence: IngestFailureEvidence,
): DocumentWorkFact["attribution"] {
  if (evidence.outcome !== "failed") return null;
  if (evidence.operation === "quality") return "unresolved";

  if (evidence.failure_code === "unsafe-target"
    || evidence.failure_code === "body-too-large"
    || evidence.failure_code === "dom-depth-exceeded"
    || evidence.failure_code === "parser-timeout"
    || evidence.failure_code === "parser-cancelled"
    || evidence.failure_code === "parser-failed") {
    return "pipeline";
  }

  if (evidence.failure_code === "malformed-feed"
    || ((evidence.operation === "fetch" || (
      evidence.operation === "attempt" && evidence.request_phase === "target"
    )) && evidence.failure_code === "http" && isHttpRefusal(evidence.http_status))) {
    return "source";
  }

  if (evidence.document_kind === "article" && evidence.operation === "parse"
    && evidence.failure_code === "empty-content") {
    return "source";
  }

  return "unresolved";
}
