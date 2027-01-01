/** How does the report separate ordinary article exclusions from source screening refusals? */
import { HarvestArticleFailureReasonSchema } from "@idhazh/common-contracts";
import type { FeedHealthStateRow } from "@idhazh/common-contracts";
import { escapeMarkdown } from "./markdown-format";

const reasonLabels: Record<string, string> = {
  FETCH_FAILED_HTTP: "HTTP request failed", FETCH_TIMEOUT: "Request timed out",
  FETCH_FAILED: "Request failed", EXTRACT_EMPTY: "No article text extracted",
  EXTRACT_FAILED: "Article extraction failed", FEED_PARSE_FAILED: "Feed parsing failed",
  REJECTED_SCREENING_MIN_WORDS: "Article below minimum word count",
  MISSING_REQUIRED_FIELDS: "Usable URL, identity or title missing",
  PAYWALL_OR_BLOCKED: "Article blocked by screening rules",
  DUPLICATE: "Duplicate article", REJECTED_DUPLICATE: "Duplicate article",
  REJECTED_AGE: "Article outside the allowed age window",
  REJECTED_SCREENING_AGE_CEILING: "Article exceeds the maximum known age",
  REJECTED_DUPLICATE_CANONICAL_CARRIER: "Duplicate story already represented",
  REJECTED_GLOBAL_CAPACITY_REACHED: "Selected article maximum reached",
  REJECTED_BELOW_MINIMUM_SCORE: "Scored below the selection minimum",
  CONCEALED_TEXT: "Article hides text from readers",
};
const stageLabels: Record<string, string> = {
  "harvest-feeds": "Technical admission",
  "screen-article-candidates": "Article screening",
  "curate-article-portfolio": "Article selection",
};
export function describeReason(reason: string) {
  return reasonLabels[reason] ?? reason.replaceAll("_", " ").toLowerCase();
}

type ExclusionGroup = { stage: string; reason: string; count: number; feeds: Set<string> };

function sortExclusionGroups(groups: ReadonlyMap<string, ExclusionGroup>) {
  return [...groups.values()].sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

function concealedTextByFeed(feeds: readonly FeedHealthStateRow[] | undefined) {
  const counts = new Map<string, number>();
  for (const feed of feeds ?? []) {
    for (const cause of feed.rejection_counts) {
      if (cause.subject === "article" && cause.reason_code === "CONCEALED_TEXT") {
        counts.set(feed.feed_id, (counts.get(feed.feed_id) ?? 0) + cause.count);
      }
    }
  }
  return [...counts].sort(([feedA, countA], [feedB, countB]) => countB - countA || feedA.localeCompare(feedB));
}

export function renderSelectionExclusions(feeds: readonly FeedHealthStateRow[] | undefined) {
  const selection = new Map<string, ExclusionGroup>();
  const technical = new Map<string, ExclusionGroup>();
  for (const feed of feeds ?? []) {
    for (const cause of feed.rejection_counts) {
      if (cause.subject !== "article") continue;
      const sourceScreening = cause.attribution === "feed" && cause.stage === "screen-article-candidates"
        && !HarvestArticleFailureReasonSchema.safeParse(cause.reason_code).success;
      if (cause.attribution !== null && !sourceScreening) continue;
      const groups = sourceScreening ? technical : selection;
      const key = JSON.stringify([cause.stage, cause.reason_code]);
      const group = groups.get(key) ?? { stage: cause.stage, reason: cause.reason_code, count: 0, feeds: new Set<string>() };
      group.count += cause.count;
      group.feeds.add(feed.feed_id);
      groups.set(key, group);
    }
  }
  const rows = sortExclusionGroups(selection);
  const refusals = sortExclusionGroups(technical);
  const concealing = concealedTextByFeed(feeds);
  return [
    "<details>", "<summary>Why articles were not selected</summary>", "",
    "## Table F - Selection exclusions", "",
    ...(rows.length ? [
      "| Id | Stage | Reason | Articles excluded | Feeds affected |", "| --- | --- | --- | --- | --- |",
      ...rows.map((row, index) => `| F${index + 1} | ${escapeMarkdown(stageLabels[row.stage] ?? row.stage.replaceAll("-", " "))} | ${escapeMarkdown(describeReason(row.reason))} | ${row.count} | ${row.feeds.size} |`),
    ] : [feeds === undefined ? "Exclusion evidence was not recorded." : "No routine exclusions were recorded."]),
    ...(concealing.length ? [
      "", "### Articles that hide text, by feed", "",
      ...concealing.map(([feed, count]) => `- ${escapeMarkdown(feed)}: ${count} ${count === 1 ? "article" : "articles"}.`),
    ] : []),
    ...(refusals.length ? [
      "", "### Technical admission refusals", "",
      ...refusals.map(row => `- ${escapeMarkdown(describeReason(row.reason))}: ${row.count} ${row.count === 1 ? "refusal" : "refusals"} across ${row.feeds.size} ${row.feeds.size === 1 ? "feed" : "feeds"}.`),
      "", "A capture can appear in both measures; do not add them.",
    ] : []),
    "", "These are recorded decisions, not a subtractable funnel. Request and extraction failures appear only in Needs attention.",
    "Per-feed reasons are retained in the downloadable Markdown run artifact.",
    "", "</details>",
  ].join("\n");
}

export function renderExclusionDiagnostics(feeds: readonly FeedHealthStateRow[]) {
  const rows = feeds.flatMap(feed => feed.rejection_counts.map(cause => ({ ...cause, feed: feed.feed_id, date: feed.date })));
  return [
    "", "<details>", "<summary>Per-feed exclusion diagnostics (artifact only)</summary>", "",
    "## Table I - Per-feed exclusion diagnostics", "",
    "| Id | Feed | UTC day | Subject | Stage | Reason code | Recorded decisions | Attribution |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map((row, index) => `| I${index + 1} | ${[row.feed, row.date, row.subject, row.stage, row.reason_code, String(row.count), row.attribution ?? "Not a failure"].map(escapeMarkdown).join(" | ")} |`),
    "", "</details>",
  ].join("\n");
}
