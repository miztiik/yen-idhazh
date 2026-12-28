/** Which story facts does one digest shard hand the topic job, and where does it keep them? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { STORY_FACTS_FILENAME, StoryFactsSchema } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import type {
  DigestMention, DigestTextAnalysisResult, DigestTextAnalysisSettings, DigestTextAnalysisTransport,
} from "./analyze-digest-article";
import { extractStoryFacts } from "./extract-story-facts";
import type { AnalysedStory } from "./extract-story-facts";
import { readPlainText } from "./read-plain-text";
import { readStoryFactRules } from "./read-story-facts-settings";
import { requestStoryParse } from "./request-story-parse";
import { resolveDigestPerformanceDirectory } from "./resolve-digest-performance-directory";

/** Facts never decide publication, so a failure is logged by its kind and the item goes on without them. */
function report(stage: "setup" | "extract" | "write", error: unknown, item_id?: string): void {
  writeEventLine({
    event: "digest_story_facts_unavailable", stage, reason: error instanceof Error ? error.name : "unknown",
    ...(item_id === undefined ? {} : { item_id }),
  });
}

/** One article as the job holds it: its Markdown and the analysis of that Markdown. */
export type ArticleEvidence = Omit<AnalysedStory, "mentions" | "tokens"> & { analysis: DigestTextAnalysisResult };

/** The analysis's names that the prose keeps word for word; a name that carried markup is dropped. */
function keptMentions(article: ArticleEvidence, prose: string): DigestMention[] {
  const source = Array.from(article.text);
  return article.analysis.mentions.flatMap(({ label, start_char, end_char }) => {
    const name = source.slice(start_char, end_char).join("").replace(/\s+/gu, " ").trim();
    const at = !name || /[\[\]*#|<>]/u.test(name) ? -1 : prose.indexOf(name);
    if (at < 0) return [];
    const start = Array.from(prose.slice(0, at)).length;
    return [{ label, start_char: start, end_char: start + Array.from(name).length }];
  });
}

async function readKeptLines(path: string): Promise<Map<string, string>> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return new Map();
    throw error;
  }
  return new Map(text.split("\n").filter(Boolean)
    .map(line => [StoryFactsSchema.parse(JSON.parse(line)).story_key, line] as const));
}

/**
 * A resumed shard keeps the lines its sealed items already wrote. Undefined when facts cannot be kept, including
 * a directory inside the item members, which the publisher would refuse.
 */
export async function openShardStoryFacts(input: {
  root: string;
  itemsDirectory: string;
  directory: string;
  settings: DigestTextAnalysisSettings;
  signal: AbortSignal;
  transport?: DigestTextAnalysisTransport;
  operation?: OperationMetadata;
}) {
  try {
    const rules = await readStoryFactRules(input.root, input.settings.language);
    const directory = await resolveDigestPerformanceDirectory(input.itemsDirectory, input.directory);
    const path = join(directory, STORY_FACTS_FILENAME);
    const lines = await readKeptLines(path);
    // A parse that timed out can still be running in the service, so the shard asks for no more after one.
    let parsing = true;
    const readParse = async (item_id: string, prose: string) => {
      let reason = prose ? "skipped" : "no_prose";
      if (parsing && prose) {
        const parse = await requestStoryParse({
          settings: input.settings, timeoutSeconds: rules.parse_timeout_seconds, text: prose,
          signal: input.signal, transport: input.transport, operation: input.operation,
        });
        if (parse.outcome === "ok") return parse;
        reason = parse.outcome;
        parsing = parse.outcome !== "timed_out";
      }
      writeEventLine({ event: "digest_story_facts_partial", item_id, missing: "parse", reason });
      return undefined;
    };
    return {
      async record(article: ArticleEvidence): Promise<void> {
        if (article.analysis.outcome !== "ok") return;
        let facts;
        try {
          // Facts are read from the prose, so no markup or page furniture reaches them; the analysis of the
          // Markdown that the rest of the job uses is unchanged.
          const text = readPlainText(article.text, rules.plain_text);
          const parse = await readParse(article.item_id, text);
          facts = extractStoryFacts({
            ...article, text, sourceText: readPlainText(article.sourceText, rules.plain_text),
            mentions: parse?.mentions ?? keptMentions(article, text), tokens: parse?.tokens,
          }, rules);
        } catch (error) {
          input.signal.throwIfAborted();
          report("extract", error, article.item_id);
          return;
        }
        lines.set(facts.story_key, JSON.stringify(facts));
        try {
          await writeAtomically(path, new TextEncoder().encode(`${[...lines.values()].join("\n")}\n`));
        } catch (error) {
          report("write", error, article.item_id);
        }
      },
    };
  } catch (error) {
    report("setup", error);
    return undefined;
  }
}
