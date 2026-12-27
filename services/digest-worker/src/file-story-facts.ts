/** Which story facts does one digest shard hand the topic job, and where does it keep them? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { STORY_FACTS_FILENAME, StoryFactsSchema } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import type { DigestTextAnalysisSettings, DigestTextAnalysisTransport } from "./analyze-digest-article";
import { extractStoryFacts } from "./extract-story-facts";
import type { AnalysedStory } from "./extract-story-facts";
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
    const readTokens = async (story: AnalysedStory) => {
      let reason = "skipped";
      if (parsing) {
        const parse = await requestStoryParse({
          settings: input.settings, timeoutSeconds: rules.parse_timeout_seconds, text: story.text,
          signal: input.signal, transport: input.transport, operation: input.operation,
        });
        if (parse.outcome === "ok") return parse.tokens;
        reason = parse.outcome;
        parsing = parse.outcome !== "timed_out";
      }
      writeEventLine({ event: "digest_story_facts_partial", item_id: story.item_id, missing: "parse", reason });
      return undefined;
    };
    return {
      async record(story: AnalysedStory): Promise<void> {
        if (story.analysis.outcome !== "ok") return;
        const tokens = await readTokens(story);
        let facts;
        try {
          facts = extractStoryFacts({ ...story, tokens }, rules);
        } catch (error) {
          report("extract", error, story.item_id);
          return;
        }
        if (facts === null) return;
        lines.set(facts.story_key, JSON.stringify(facts));
        try {
          await writeAtomically(path, new TextEncoder().encode(`${[...lines.values()].join("\n")}\n`));
        } catch (error) {
          report("write", error, story.item_id);
        }
      },
    };
  } catch (error) {
    report("setup", error);
    return undefined;
  }
}
