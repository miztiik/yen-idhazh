/** Name terminal article failures without loading producer-only validation. */
export const SOURCE_ARTICLE_REFUSAL_REASONS = [
  "FETCH_FAILED", "FETCH_FAILED_HTTP", "EXTRACT_FAILED", "EXTRACT_EMPTY", "MISSING_REQUIRED_FIELDS",
  "PAYWALL_OR_BLOCKED", "REJECTED_SCREENING_MIN_WORDS",
] as const;

export const HARVEST_ARTICLE_FAILURE_REASONS = [
  "FETCH_FAILED", "FETCH_FAILED_HTTP", "FETCH_TIMEOUT", "EXTRACT_FAILED", "EXTRACT_EMPTY",
] as const;

const sourceRefusals: ReadonlySet<unknown> = new Set(SOURCE_ARTICLE_REFUSAL_REASONS);
const terminalFailures: ReadonlySet<unknown> = new Set([
  ...SOURCE_ARTICLE_REFUSAL_REASONS, ...HARVEST_ARTICLE_FAILURE_REASONS, "CONCEALED_TEXT",
]);

export const isSourceArticleRefusalReason = (value: unknown): boolean => sourceRefusals.has(value);
export const isTerminalArticleFailureReason = (value: unknown): boolean => terminalFailures.has(value);
