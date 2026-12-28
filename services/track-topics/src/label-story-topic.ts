/** What name and one-sentence summary does the model give a topic from its stories' evidence? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { cleanLine, completeLine } from "./clean-model-line";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { ReplyRefused, type Generate } from "./generate-text";

const replySchema = (settings: TrackTopicsSettings["labels"]) => ({
  type: "object",
  additionalProperties: false,
  required: ["title", "summary"],
  properties: {
    title: { type: "string", minLength: 1, maxLength: settings.title_chars },
    summary: { type: "string", minLength: 1, maxLength: settings.summary_chars },
  },
});
const Reply = z.strictObject({ title: z.string(), summary: z.string() });

export function keywordTitle(keywords: readonly string[]): string {
  return keywords.slice(0, 3).join(", ") || "Unnamed topic";
}

const stems = (term: string) => term.toLowerCase().split(/\s+/u).map(word => word.replace(/s$/u, ""));
const squash = (term: string) => term.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").replace(/s$/u, "");

/** A term whose words, or spelling, a higher-ranked term already has adds nothing to a topic's name. */
export function distinctKeywords<T extends { term: string }>(ranked: readonly T[]): T[] {
  return ranked.filter((keyword, index) => !ranked.slice(0, index).some(higher => {
    const seen = new Set(stems(higher.term));
    return squash(higher.term) === squash(keyword.term) || stems(keyword.term).every(word => seen.has(word));
  }));
}

/** A final dot is not part of a name, unless it closes an initial as in "U.S.". */
const cleanTitle = (title: string) =>
  cleanLine(title).replace(/^"+|"+$/gu, "").replace(/(?<!(?<!\p{L})\p{Lu})\.+$/u, "").trim();

export type ModelName =
  | { title: string; summary: string | null; reason: null }
  | { title: null; summary: null; reason: "unusable_reply" | "refused_title" };

export async function labelStoryTopic(input: {
  /** Phrases from the headlines, best first. */
  phrases: readonly string[];
  keywords: readonly string[];
  headlines: readonly string[];
  sentences: readonly string[];
  /** Nearby topics, whose headlines the name must not fit. */
  neighbours: readonly { name: string | null; headlines: readonly string[] }[];
  settings: TrackTopicsSettings["labels"];
  system: string;
  generate: Generate;
  signal: AbortSignal;
}): Promise<ModelName> {
  const { settings } = input;
  const clip = (text: string) => text.slice(0, settings.sentence_chars);
  const parts = [untrustedBlock([
    `Phrases: ${input.phrases.join(" | ")}`,
    `Keywords: ${input.keywords.join(", ")}`,
    `Headlines: ${input.headlines.map(clip).join(" | ")}`,
    `Topic sentences: ${input.sentences.map(clip).join(" | ")}`,
  ].join("\n"))];
  if (input.neighbours.length > 0) {
    parts.push(`Neighbouring topics, which the name must not fit:\n${untrustedBlock(input.neighbours
      .map(neighbour => `${neighbour.name ?? "Unnamed"}: ${neighbour.headlines.map(clip).join(" | ")}`).join("\n"))}`);
  }
  try {
    const content = await input.generate({
      system: input.system, user: parts.join("\n\n"), name: "topic_label", schema: replySchema(settings),
      maxTokens: settings.max_tokens, temperature: settings.temperature, signal: input.signal,
    });
    const reply = Reply.parse(JSON.parse(content));
    // A title that reaches the grammar's cap was cut mid-word.
    if (reply.title.length >= settings.title_chars) return { title: null, summary: null, reason: "refused_title" };
    return { title: cleanTitle(reply.title), summary: completeLine(reply.summary, settings.summary_chars), reason: null };
  } catch (error) {
    // A bad reply leaves the headlines to name the topic; a server that cannot answer still fails the method.
    if (!(error instanceof ReplyRefused || error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
    return { title: null, summary: null, reason: "unusable_reply" };
  }
}
