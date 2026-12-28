/** Which cleaned collection does a frozen extraction become once each outlet's own furniture is removed? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ReferenceExtractionRowSchema } from "./declare-reference-rows";
import type { ReferenceExtractionRow, ReferenceLocalConfig, ReferenceQualityFlag } from "./declare-reference-rows";
import { extractionDir } from "./export-reference-urls";
import { flagsOf, nearDuplicates, sketchText } from "./flag-article-text";
import { field, FIELD_WIDTH, report } from "./format-report";
import type { Report } from "./format-report";
import { ARTICLES_FILE, METADATA_FILE, readExtractionRows, readTextIfPresent } from "./read-reference-files";
import { cleanedDir } from "./select-reference-urls";
import { compareCodePoints, splitLines, splitWords, trimText } from "./split-article-text";
import { writeReferenceCollection } from "./write-reference-collection";
import { pathUnder, sha256Hex, shownPath } from "./write-reference-files";

type Settings = ReferenceLocalConfig["cleaning"];
type Stripped = { text: string; lines: number; words: number };

/** The lines each outlet repeats across most of its own articles: it reads like prose and is not news. */
export function furnitureByPublisher(
  articles: readonly ReferenceExtractionRow[], settings: Settings,
): Map<string, Set<string>> {
  const grouped = new Map<string, ReferenceExtractionRow[]>();
  for (const row of articles) grouped.set(row.publisher, [...grouped.get(row.publisher) ?? [], row]);
  const found = new Map<string, Set<string>>();
  for (const [publisher, group] of grouped) {
    if (group.length < settings.publisher_min_articles) continue;
    const counted = new Map<string, number>();
    for (const row of group) {
      for (const line of new Set(splitLines(row.text ?? "").map(trimText).filter(line => line !== ""))) {
        counted.set(line, (counted.get(line) ?? 0) + 1);
      }
    }
    const floor = Math.max(settings.repeat_min_count, Math.trunc(group.length * settings.repeat_min_share));
    const repeated = new Set([...counted].filter(([, count]) => count >= floor).map(([line]) => line));
    if (repeated.size > 0) found.set(publisher, repeated);
  }
  return found;
}

export function stripFurniture(text: string, furniture: ReadonlySet<string>): Stripped {
  const kept: string[] = [];
  let lines = 0;
  let words = 0;
  for (const line of splitLines(text)) {
    if (furniture.has(trimText(line))) {
      lines += 1;
      words += splitWords(line).length;
      continue;
    }
    kept.push(line);
  }
  const cleaned = kept.join("\n").replace(/^\n+|(?<!\n)\n+$/g, "");
  return { text: cleaned === "" ? "" : `${cleaned}\n`, lines, words };
}

export async function cleanReferenceUrls(input: {
  root: string; datasetDir: string; local: ReferenceLocalConfig; runId: string; cleanId: string;
}): Promise<Report> {
  const source = join(extractionDir(input.datasetDir, input.runId), ARTICLES_FILE);
  if (await readTextIfPresent(source) === null) {
    return report([`no extraction at ${shownPath(input.root, source)}. Run \`export-urls\` first`], 1);
  }
  const unique = new Map<string, ReferenceExtractionRow>();
  for (const row of await readExtractionRows(source)) {
    if (row.status === "ok" && row.text && !unique.has(row.url_key)) unique.set(row.url_key, row);
  }
  const articles = [...unique.values()];
  const settings = input.local.cleaning;
  const furniture = furnitureByPublisher(articles, settings);
  const none = new Set<string>();

  // Stripped before judging: two articles sharing an outlet's disclaimer are not one story.
  const stripped = new Map<string, Stripped>(articles.map(row => {
    const original = row.text!;
    const result = stripFurniture(original, furniture.get(row.publisher) ?? none);
    const before = splitWords(original).length;
    const refused = (before && result.words / before > settings.max_removed_share) || splitWords(result.text).length === 0;
    return [row.url_key, refused ? { text: original, lines: 0, words: 0 } : result];
  }));
  const twins = nearDuplicates(
    new Map(articles.map(row => [row.url_key, sketchText(stripped.get(row.url_key)!.text)])),
    settings.near_duplicate_jaccard,
  );

  const cleaned: ReferenceExtractionRow[] = [];
  const dropped = new Map<ReferenceQualityFlag, number>();
  const flagged = new Map<ReferenceQualityFlag, number>();
  const removedWords = new Map<string, number>();
  const removedLines = new Map<string, Set<string>>();
  const counts = { lines: 0, wordsIn: 0, overCleaned: 0 };
  const count = (map: Map<ReferenceQualityFlag, number>, flag: ReferenceQualityFlag) => map.set(flag, (map.get(flag) ?? 0) + 1);

  for (const row of [...articles].sort((a, b) => compareCodePoints(a.url_key, b.url_key))) {
    const original = row.text!;
    const before = splitWords(original).length;
    const { text, lines, words } = stripped.get(row.url_key)!;
    const own = furniture.get(row.publisher) ?? none;
    const flags = new Set<ReferenceQualityFlag>(flagsOf(text, {
      words_min: settings.words_min, short_line_words: 5, link_dump_ratio: 0.6, promo_hits: settings.promo_hits,
      sentence_words_min: settings.sentence_words_min, fragment_ratio_min: settings.fragment_ratio_min,
      near_duplicate_jaccard: settings.near_duplicate_jaccard,
    }));
    if (twins.has(row.url_key)) flags.add("near_duplicate");
    // A rule that could empty an article flags it instead of doing so quietly.
    if (text === original && own.size > 0 && before) {
      const wholly = stripFurniture(original, own);
      if (wholly.words && (wholly.words / before > settings.max_removed_share || splitWords(wholly.text).length === 0)) {
        counts.overCleaned += 1;
        flags.add("over_cleaned");
      }
    }
    for (const flag of flags) count(flagged, flag);
    const drop = [...flags].filter(flag => settings.drop_flags.includes(flag)).sort();
    if (drop.length > 0) {
      for (const flag of drop) count(dropped, flag);
      continue;
    }
    counts.lines += lines;
    counts.wordsIn += before;
    if (words) {
      removedWords.set(row.publisher, (removedWords.get(row.publisher) ?? 0) + words);
      const taken = splitLines(original).map(trimText).filter(line => line !== "" && own.has(line));
      removedLines.set(row.publisher, new Set([...removedLines.get(row.publisher) ?? [], ...taken]));
    }
    cleaned.push(ReferenceExtractionRowSchema.parse({
      ...row, text, article_words: splitWords(text).length, article_sha256: sha256Hex(text),
      quality_flags: [...flags].sort(),
    }));
  }

  const sorted = <Value>(map: ReadonlyMap<string, Value>) => Object.fromEntries(
    [...map].sort((a, b) => compareCodePoints(a[0], b[0])),
  );
  const target = join(cleanedDir(input.datasetDir, input.cleanId), ARTICLES_FILE);
  const sourceDigest = sha256Hex(await readFile(source));
  const { meta } = await writeReferenceCollection({
    root: input.root, phase: "cleaning", inputPath: source, outputPath: target,
    metadataPath: join(cleanedDir(input.datasetDir, input.cleanId), METADATA_FILE), rows: cleaned,
    rowSchema: ReferenceExtractionRowSchema, settings: input.local,
    totals: written => ({
      cleaning_totals: {
        extraction_sha256: sourceDigest,
        articles_in: articles.length,
        articles_out: written.length,
        articles_dropped: articles.length - written.length,
        words_in: counts.wordsIn,
        words_out: written.reduce((total, row) => total + splitWords(row.text ?? "").length, 0),
        lines_removed: counts.lines,
        over_cleaned: counts.overCleaned,
        dropped_by_flag: sorted(dropped),
        flagged_by_flag: sorted(flagged),
        removed_words_by_publisher: sorted(removedWords),
        removed_lines: sorted(new Map([...removedLines].map(([name, lines]) => [name, [...lines].sort(compareCodePoints)]))),
      },
    }),
  });
  const totals = meta.cleaning_totals!;
  return report([
    field("cleaned", pathUnder(input.root, target)),
    field("articles in", totals.articles_in),
    field("articles out", totals.articles_out),
    field("articles dropped", totals.articles_dropped),
    field("words in", totals.words_in.toLocaleString("en-US")),
    field("words out", totals.words_out.toLocaleString("en-US")),
    field("furniture lines removed", totals.lines_removed.toLocaleString("en-US")),
    field("publishers trimmed", Object.keys(totals.removed_words_by_publisher).length),
    field("saved by the safety valve", totals.over_cleaned),
    ...Object.entries(totals.dropped_by_flag).map(([flag, held]) => `  dropped ${flag.padEnd(FIELD_WIDTH - 10)} ${held}`),
  ]);
}
