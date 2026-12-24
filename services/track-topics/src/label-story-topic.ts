/** What short name and one-sentence summary does a topic's keywords and central stories support? */
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import { z } from "zod";
import { cleanLine } from "./clean-model-line";
import type { LabelTopicRequest } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { ReplyRefused, type Generate } from "./generate-text";

// The lengths keep the whole JSON object inside the reply budget, so a reply cannot be cut mid-field.
const TITLE_CHARS = 40;
const SUMMARY_CHARS = 160;
const MAX_TITLE_WORDS = 6;

const REPLY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "summary"],
  properties: {
    title: { type: "string", minLength: 1, maxLength: TITLE_CHARS },
    summary: { type: "string", minLength: 1, maxLength: SUMMARY_CHARS },
  },
};
const Reply = z.strictObject({ title: z.string(), summary: z.string() });

export function keywordTitle(keywords: readonly string[]): string {
  return keywords.slice(0, 3).join(", ") || "Unnamed topic";
}

const stems = (term: string) => term.toLowerCase().split(/\s+/u).map(word => word.replace(/s$/u, ""));

/** A term whose words all appear in a higher-ranked term adds nothing to a topic's name. */
export function distinctKeywords<T extends { term: string }>(ranked: readonly T[]): T[] {
  return ranked.filter((keyword, index) => !ranked.slice(0, index).some(higher => {
    const seen = new Set(stems(higher.term));
    return stems(keyword.term).every(word => seen.has(word));
  }));
}

export async function labelStoryTopic(input: {
  request: LabelTopicRequest;
  settings: TrackTopicsSettings["labels"];
  system: string;
  generate: Generate;
  signal: AbortSignal;
}): Promise<{ title: string; summary: string | null; fallback: boolean }> {
  const { request, settings } = input;
  const user = untrustedBlock([
    `Keywords: ${request.keywords.slice(0, settings.keywords).join(", ")}`,
    `Headlines: ${request.titles.slice(0, settings.titles).join(" | ")}`,
    `Excerpt: ${request.excerpt.slice(0, settings.excerpt_chars)}`,
  ].join("\n"));
  try {
    const content = await input.generate({
      system: input.system, user, name: "topic_label", schema: REPLY_SCHEMA,
      maxTokens: settings.max_tokens, temperature: settings.temperature, signal: input.signal,
    });
    const reply = Reply.parse(JSON.parse(content));
    const title = cleanLine(reply.title);
    const words = title.split(" ").filter(Boolean).length;
    if (words >= 1 && words <= MAX_TITLE_WORDS) return { title, summary: cleanLine(reply.summary), fallback: false };
  } catch (error) {
    // A bad reply names the topic from its keywords; a server that cannot answer still fails the method.
    if (!(error instanceof ReplyRefused || error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
  }
  return { title: keywordTitle(request.keywords), summary: null, fallback: true };
}
