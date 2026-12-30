/** Admit one manually supplied JSONL file without trusting its article keys or origin claims. */
import { deriveUrlKey, RecordedInstantSchema, UrlSchema } from "@idhazh/common-contracts";
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { CorpusFault } from "./declare-corpus-contracts";
import type { CorpusSettings } from "./load-corpus-settings";
import { readBoundedFile } from "./read-corpus-snapshot";
import type { SavedArticleIntake } from "./read-saved-articles";
import { resolvePrivatePath } from "./write-corpus-parts";

export const ImportArticleSchema = z.object({
  text: z.string(),
  canonical_url: UrlSchema.nullish(),
  captured_at: RecordedInstantSchema.nullish(),
  truncated: z.boolean().nullish(),
});

export async function readImportArticles(input: {
  root: string; path: string; settings: CorpusSettings; maxItems: number; signal: AbortSignal;
}): Promise<SavedArticleIntake> {
  const { root, path, settings, maxItems, signal } = input;
  const contents = await (async () => {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        await readBoundedFile(await resolvePrivatePath(root, path), settings.max_input_bytes, signal, "input_limit"),
      );
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof CorpusFault && error.code === "input_limit") throw error;
      throw new CorpusFault("invalid_input");
    }
  })();
  const candidates: SavedArticleIntake["candidates"] = [];
  let observed = 0, invalid = 0, offset = 0;
  while (offset < contents.length && observed < maxItems) {
    signal.throwIfAborted();
    const next = contents.indexOf("\n", offset);
    const line = contents.slice(offset, next < 0 ? contents.length : next);
    offset = next < 0 ? contents.length : next + 1;
    observed++;
    try {
      if (Buffer.byteLength(line) > settings.max_article_bytes) { invalid++; continue; }
      const article = ImportArticleSchema.parse(JSON.parse(line));
      const text = sanitizeText(article.text);
      if (text === "") { invalid++; continue; }
      const canonical = article.canonical_url == null ? null : new URL(article.canonical_url);
      if (canonical !== null) canonical.hash = "";
      candidates.push({
        row: { text, url_key: canonical === null ? null : deriveUrlKey(canonical.href),
          captured_at: article.captured_at ?? null, truncated: article.truncated ?? null, publisher_id: null,
          substance_share: null },
        substanceScore: null, substanceWords: text.split(/\s+/u).length,
      });
    } catch (error) {
      if (!(error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
      invalid++;
    }
  }
  return { noInput: observed === 0, coverage: offset < contents.length ? "partial" : "read", candidates,
    counts: { observed_items: observed, eligible_articles: candidates.length, invalid_items: invalid,
      fetch_failed_items: 0, extract_failed_items: 0, quality_rejected_items: 0,
      truncated_candidates: candidates.filter(({ row }) => row.truncated).length },
  };
}
