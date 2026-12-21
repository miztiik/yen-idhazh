/** Stream one uncapped sanitized extraction per canonical URL into a private execution file. */
import { PARSED_ARTICLE_VERSION, ParsedArticleSchema } from "@idhazh/common-contracts";
import type { FeedIngestCandidate } from "@idhazh/common-contracts";
import type { PlanInputs } from "./load-plan-inputs";
import type { RunContext } from "./resolve-run-context";
import { parsedArticlesPath } from "./selected-artifact-path";
import { createPrivateJsonlWriter } from "./write-private-jsonl";

export function createParsedArticleExport(inputs: PlanInputs, context: RunContext) {
  const writer = createPrivateJsonlWriter(inputs.root,
    parsedArticlesPath(inputs.settings.inputs.artifact_root, context), ParsedArticleSchema);
  const seen = new Set<string>();
  let writeFailed = false;
  return {
    async record(candidate: FeedIngestCandidate, extracted: { article_text: string; word_count: number }) {
      if (writeFailed || seen.has(candidate.url_key)) return;
      seen.add(candidate.url_key);
      try {
        await writer.append({
          schema_version: PARSED_ARTICLE_VERSION,
          run_id: context.run_id, attempt: context.writer.attempt, git_sha: context.writer.git_sha,
          candidate_id: candidate.candidate_id, canonical_url: candidate.canonical_url, url_key: candidate.url_key,
          title: candidate.title, feed_id: candidate.feed_id, feed_title: candidate.source.title,
          feed_url: candidate.source.feed_url, publisher_id: candidate.source.publisher_id,
          author: candidate.author, categories: candidate.categories, published_at: candidate.published_at,
          collected_at: candidate.fetched_at, article_text: extracted.article_text, word_count: extracted.word_count,
        });
      } catch {
        // The writer reports the failure at finish without rejecting this planning candidate.
        writeFailed = true;
      }
    },
    finish(publish: boolean) {
      return writer.finish(publish ? "complete" : "discard");
    },
  };
}

export type ParsedArticleExport = ReturnType<typeof createParsedArticleExport>;
