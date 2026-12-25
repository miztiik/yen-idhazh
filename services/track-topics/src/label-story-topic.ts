/** What short name and one-sentence summary do a topic's keywords and topic sentences support? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { cleanLine, completeLine } from "./clean-model-line";
import type { LabelReason, LabelTopicRequest } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { ReplyRefused, type Generate } from "./generate-text";

// A title longer than this is a sentence, not a name.
const MAX_TITLE_WORDS = 6;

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

/** A term that repeats a higher-ranked one, or only names a publisher, adds nothing to a topic's name. */
export function distinctKeywords<T extends { term: string }>(ranked: readonly T[], publishers: readonly string[] = []): T[] {
  // "Daily - World" is the publisher "Daily".
  const named = new Set(publishers.map(name => squash(name.split(" - ")[0]!)));
  const candidates = ranked.filter(keyword => !named.has(squash(keyword.term)));
  return candidates.filter((keyword, index) => !candidates.slice(0, index).some(higher => {
    const seen = new Set(stems(higher.term));
    return squash(higher.term) === squash(keyword.term) || stems(keyword.term).every(word => seen.has(word));
  }));
}

export async function labelStoryTopic(input: {
  request: LabelTopicRequest;
  settings: TrackTopicsSettings["labels"];
  system: string;
  generate: Generate;
  signal: AbortSignal;
}): Promise<{ title: string; summary: string | null; reason: LabelReason | null }> {
  const { request, settings } = input;
  const user = untrustedBlock([
    `Keywords: ${request.keywords.slice(0, settings.keywords).join(", ")}`,
    `Topic sentences: ${request.sentences.slice(0, settings.sentences)
      .map(sentence => sentence.slice(0, settings.sentence_chars)).join(" | ")}`,
  ].join("\n"));
  let reason: LabelReason = "unusable_reply";
  try {
    const content = await input.generate({
      system: input.system, user, name: "topic_label", schema: replySchema(settings),
      maxTokens: settings.max_tokens, temperature: settings.temperature, signal: input.signal,
    });
    const reply = Reply.parse(JSON.parse(content));
    const title = cleanLine(reply.title);
    const words = title.split(" ").filter(Boolean).length;
    if (words >= 1 && words <= MAX_TITLE_WORDS && reply.title.length < settings.title_chars) {
      return { title, summary: completeLine(reply.summary, settings.summary_chars), reason: null };
    }
    reason = "refused_title";
  } catch (error) {
    // A bad reply names the topic from its keywords; a server that cannot answer still fails the method.
    if (!(error instanceof ReplyRefused || error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
  }
  return { title: keywordTitle(request.keywords), summary: null, reason };
}
