/** What does the planner read from the pages a test names? */
import { prepareArticleInput } from "./api/prepare-article-input";
import type { GivenPage } from "./declare-given-pages-request";
import { deriveArticleIdentity, InvalidArticleUrlError } from "./harvest-feeds/article-identity";
import { ArticleParserPool } from "./harvest-feeds/article-parser-pool";
import type { ArticleParserResult } from "./harvest-feeds/article-parser-worker";
import { ArticleExtractionError } from "./harvest-feeds/dom-extractor";
import { createSourceFetcher } from "./harvest-feeds/fetch-source";
import type { FetchResult, SourceFetcher } from "./harvest-feeds/fetch-source";
import { utcTimestamp } from "./harvest-feeds/harvest-types";
import type { ConfiguredSource, HarvestInputs } from "./harvest-feeds/load-harvest-inputs";
import { parseDocument } from "./harvest-feeds/parse-document";
import { ParserError } from "./harvest-feeds/parser-error";
import { resolveArticleTitle } from "./harvest-feeds/prepare-article";
import { diagnosticUrl } from "./logging/diagnostic-url";

type GivenFeed = Pick<ConfiguredSource, "publisher_id" | "tier" | "weight">;
export type GivenPageRead = GivenFeed & {
  feed_id: string; url_key: string; canonical_url: string; title: string;
  fetched_at: string; article_text: string; word_count: number;
  extractor_version: string; sanitizer_version: string;
};
export type ReadGivenPagesOptions = {
  clock?: () => Date; boundary?: NonNullable<Parameters<typeof createSourceFetcher>[2]>;
};

/** Names the page by its diagnostic address and feed, and the cause by a closed word, never by what the host wrote. */
export class UnreadablePageError extends Error {
  constructor(page: Pick<GivenPage, "feed_id" | "url">, reason: string) {
    super(`${diagnosticUrl(page.url) ?? "an address withheld from diagnostics"} of feed ${page.feed_id} (${reason})`);
    this.name = "UnreadablePageError";
  }
}

function describeFetchFailure(fetched: FetchResult): string {
  return `fetch failed: ${fetched.failure ?? "no body"}${fetched.http_status === null ? "" : ` ${fetched.http_status}`}`;
}

/** Fetch, extract and cut one page exactly as the planner does for an offered article; the headline is the test's. */
export async function readGivenPage(
  page: GivenPage, feed: GivenFeed,
  deps: {
    fetcher: Pick<SourceFetcher, "fetch">; pool: ArticleParserPool;
    inputs: Pick<HarvestInputs, "config" | "extraction">; clock?: () => Date;
  },
): Promise<GivenPageRead> {
  const { fetcher, pool, inputs } = deps;
  let identity: ReturnType<typeof deriveArticleIdentity>;
  try { identity = deriveArticleIdentity(page.url); }
  catch (error) {
    if (error instanceof InvalidArticleUrlError) throw new UnreadablePageError(page, "invalid address");
    throw error;
  }
  const fetched = await fetcher.fetch(identity.canonical_url, undefined, "article", undefined, feed.publisher_id);
  const fetched_at = utcTimestamp(deps.clock);
  if (fetched.body === null) throw new UnreadablePageError(page, describeFetchFailure(fetched));
  let extracted: ArticleParserResult;
  try {
    extracted = await parseDocument("article", fetched.body, identity.canonical_url, inputs.extraction, pool,
      { timeout_ms: inputs.config.harvest.parse_timeout_ms });
  } catch (error) {
    if (error instanceof ArticleExtractionError || error instanceof ParserError) {
      throw new UnreadablePageError(page, `extraction failed: ${error.reason}`);
    }
    throw error;
  }
  const { quality } = extracted;
  if (extracted.paywall === true) throw new UnreadablePageError(page, "paywall");
  if (quality === null || extracted.article_text.trim() === "") throw new UnreadablePageError(page, "no usable text");
  if (quality.rejected) throw new UnreadablePageError(page, `extraction rejected: ${quality.failure_code}`);
  const title = resolveArticleTitle(page.title, null);
  if (title === null) throw new UnreadablePageError(page, "no title");
  const prepared = prepareArticleInput(extracted, inputs.config.harvest.max_input_words);
  return {
    feed_id: page.feed_id, publisher_id: feed.publisher_id, tier: feed.tier, weight: feed.weight,
    url_key: identity.url_key, canonical_url: identity.canonical_url, title,
    fetched_at, article_text: prepared.article_text, word_count: prepared.word_count,
    extractor_version: quality.extractor_version, sanitizer_version: quality.sanitizer_version,
  };
}

/** Read every page, in order, with one fetcher; a page that cannot be read fails the run only after all were tried. */
export async function readGivenPages(
  pages: readonly GivenPage[], harvest: HarvestInputs, options: ReadGivenPagesOptions = {},
): Promise<GivenPageRead[]> {
  const active = new Map(harvest.sources.filter(source => source.status === "active").map(source => [source.id, source]));
  const named = pages.map(page => {
    const feed = active.get(page.feed_id);
    if (feed === undefined) throw new Error(`A given page needs an active configured feed, and ${page.feed_id} is not one`);
    return { page, feed };
  });
  const fetcher = createSourceFetcher(harvest.config.harvest, harvest.extraction, {
    include_private_suffixes: harvest.config.curate_articles.website_grouping.include_private_suffixes,
    ...options.boundary,
  }, options.clock);
  // Pages are read one at a time, so one parser worker is enough.
  const pool = new ArticleParserPool(1);
  const read: GivenPageRead[] = [];
  const unreadable: string[] = [];
  try {
    for (const { page, feed } of named) {
      try {
        read.push(await readGivenPage(page, feed, {
          fetcher, pool, inputs: harvest, ...(options.clock === undefined ? {} : { clock: options.clock }),
        }));
      } catch (error) {
        if (!(error instanceof UnreadablePageError)) throw error;
        unreadable.push(error.message);
      }
    }
  } finally {
    pool.close();
    await fetcher.close();
  }
  if (unreadable.length > 0) throw new Error(`A given page could not be read: ${unreadable.join("; ")}`);
  return read;
}
