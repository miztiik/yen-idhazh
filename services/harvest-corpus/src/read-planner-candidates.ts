/** Read the current planner's sanitized article evidence without waiting for model Work. */
import { readDigestSelection } from "@idhazh/common-contracts";
import { CorpusFault } from "./declare-corpus-contracts";
import type { CorpusStartup } from "./declare-corpus-contracts";
import { findLengthBand } from "./find-length-band";
import type { LengthBandEdges } from "./find-length-band";
import type { CorpusSettings } from "./load-corpus-settings";
import { readBoundedFile } from "./read-corpus-snapshot";
import type { SavedArticleIntake } from "./read-saved-articles";
import { resolvePrivatePath } from "./write-corpus-parts";

/** One article from each length bucket in turn, each bucket keeping the planner's order. */
function takeInTurns<T extends { article_text: string }>(
  articles: readonly T[], limit: number, edges: LengthBandEdges | undefined,
): T[] {
  const queues: T[][] = [[], [], []];
  for (const article of articles) queues[findLengthBand(article.article_text, edges)]!.push(article);
  const batch: T[] = [];
  for (let turn = 0; batch.length < Math.min(limit, articles.length); turn++) {
    for (const queue of queues) if (turn < queue.length && batch.length < limit) batch.push(queue[turn]!);
  }
  return batch;
}

export async function readPlannerCandidates(input: {
  root: string; startup: CorpusStartup; settings: CorpusSettings; maxItems: number; signal: AbortSignal;
}): Promise<SavedArticleIntake> {
  const { root, startup, settings, maxItems, signal } = input;
  const { publication, harvest } = startup;
  if (!publication?.selection_path || publication.dispatch_count === undefined) throw new CorpusFault("invalid_input");
  const { selection_path, dispatch_count } = publication;
  const selection = await (async () => {
    try {
      const path = await resolvePrivatePath(root, selection_path);
      const bytes = await readBoundedFile(path, settings.max_input_bytes, signal, "input_limit");
      return readDigestSelection(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
        dispatch_count);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof CorpusFault && error.code === "input_limit") throw error;
      throw new CorpusFault("invalid_input");
    }
  })();
  if (selection.run_id !== harvest.run_id || selection.attempt !== harvest.attempt
    || selection.producer_sha !== harvest.git_sha || selection.date !== harvest.digest_date) {
    throw new CorpusFault("invalid_input");
  }
  const selected = takeInTurns(selection.articles, maxItems, settings.length_band_words);
  const candidates = selected.flatMap(article => {
    signal.throwIfAborted();
    if (Buffer.byteLength(article.article_text, "utf8") > settings.max_article_bytes) return [];
    return [{
      row: { url_key: article.url_key, captured_at: article.fetched_at, text: article.article_text, truncated: false,
        publisher_id: article.publisher_id,
        substance_score: article.ratings.adjustments.find(term => term.term === "substance_quality_score")!.value },
      substanceWords: article.substance_word_count,
    }];
  });
  return {
    noInput: selected.length === 0,
    coverage: selection.articles.length > selected.length ? "partial" : "read",
    counts: { observed_items: selected.length, eligible_articles: candidates.length,
      invalid_items: selected.length - candidates.length, fetch_failed_items: 0, extract_failed_items: 0,
      quality_rejected_items: 0, truncated_candidates: 0 },
    candidates,
  };
}
