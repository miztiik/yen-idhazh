/** Which saved article failure ended an item's work? */
import type { Article } from "@idhazh/common-contracts/schemas/article";
import { foldItemHealthDetail } from "@idhazh/common-contracts/fold-item-health-detail";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";

type ArticleFailure = Pick<ItemHealthRow, "code" | "stage" | "http_status" | "detail">;
const BLOCKED_REASONS = new Set([
  "no host in address", "port is not a number", "address is not valid",
  "address resolves inward", "address is not on the public internet",
]);
const NETWORK_ERRORS = new Set(["URLError", "TimeoutError", "OSError", "IncompleteRead"]);

function failure(code: ItemHealthRow["code"], stage: ItemHealthRow["stage"],
  http_status: number | null = null, detail: string | null = null): ArticleFailure {
  return { code, stage, http_status, detail };
}

export function classifyCensusArticle(article: Article): ArticleFailure {
  const detail = article.failure_detail ?? "";
  if (article.status === "extract_failed") {
    if (article.failure_code !== null) return failure(article.failure_code, "extract");
    if (detail === "extractor found no article text") return failure("no_text", "extract");
    if (detail.startsWith("only ") && detail.endsWith(" words extracted; page furniture is short")) {
      return failure("too_short", "extract");
    }
    return failure("unknown", "extract", null, foldItemHealthDetail("extract failed for an untyped reason"));
  }
  if (article.status === "robots_denied") {
    if (detail === "robots.txt disallows this path") return failure("robots_denied", "fetch");
    if (detail === "robots.txt could not be reached") return failure("robots_unreachable", "fetch");
    if (BLOCKED_REASONS.has(detail) || detail.startsWith("scheme ")) return failure("blocked_address", "fetch");
    return failure("unknown", "fetch", null, foldItemHealthDetail("fetch failed for an untyped reason"));
  }
  const matched = /^HTTP ([0-9]{3})$/.exec(detail);
  if (matched) {
    const status = Number(matched[1]);
    if (status === 429) return failure("http_rate_limited", "fetch", status);
    if (status >= 400 && status < 500) return failure("http_client_error", "fetch", status);
    if (status >= 500 && status < 600) return failure("http_server_error", "fetch", status);
  }
  if (NETWORK_ERRORS.has(detail)) return failure("network_error", "fetch");
  return failure("unknown", "fetch", null, foldItemHealthDetail("fetch failed for an untyped reason"));
}
