/** Which offers does the model pick for the day, and how does it rate each one? */
import { randomInt } from "node:crypto";
import { z } from "zod";
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { ReplyRefused, type ThinkleCandidate, type ThinklePick } from "./declare-thinkle-contracts";
import type { Generate, ThinkleRequest } from "./generate-thinkle-reply";
import { cleanLine } from "./sanitize-thinkle";

export type Shuffle = <Value>(values: readonly Value[]) => Value[];

export const shuffle: Shuffle = values => {
  const shuffled = [...values];
  for (let last = shuffled.length - 1; last > 0; last--) {
    const other = randomInt(last + 1);
    [shuffled[last], shuffled[other]] = [shuffled[other]!, shuffled[last]!];
  }
  return shuffled;
};

/** Code's own order picks when the model does not: the best-ranked first. */
export function pickByCode(items: readonly ThinkleCandidate[], picks: number): ThinklePick {
  const ranked = [...items].sort((left, right) => left.rank - right.rank).map(item => item.item_id);
  return { picked_by: "code", shown: ranked, ratings: null, picks: ranked.slice(0, picks), reason: null };
}

export const clipWords = (text: string, words: number): string =>
  text.split(/\s+/u).filter(Boolean).slice(0, words).join(" ");

function listOffers(items: readonly ThinkleCandidate[], settings: ThinkleSettings): string {
  const clip = (title: string) => clipWords(title, settings.title_words);
  return items.map((item, index) => {
    const lines = [`${index + 1}. ${clip(item.title)}`];
    if (item.also.length > 0) lines.push(`also: ${item.also.map(clip).join(" | ")}`);
    if (settings.pick_story_words > 0) lines.push(`story: ${clipWords(item.story, settings.pick_story_words)}`);
    return lines.join("\n");
  }).join("\n");
}

function replySchema(count: number, picks: number, reasonChars: number): Record<string, unknown> {
  const numbers = Array.from({ length: count }, (_, index) => index + 1);
  return {
    type: "object", additionalProperties: false, required: ["ratings", "picks", "reason"],
    properties: {
      // One key an item: in a bare list the model loses count and rates positions 3, 2, 1, 0.
      ratings: {
        type: "object", additionalProperties: false, required: numbers.map(String),
        properties: Object.fromEntries(numbers.map(number => [number, { type: "integer", enum: [0, 1, 2, 3] }])),
      },
      picks: { type: "array", items: { type: "integer", enum: numbers }, minItems: 1, maxItems: picks },
      reason: { type: "string", maxLength: reasonChars },
    },
  };
}

export function pickRequest(shown: readonly ThinkleCandidate[], prompt: string, settings: ThinkleSettings): ThinkleRequest {
  return {
    system: prompt.trim(), user: untrustedBlock(listOffers(shown, settings)), name: "thinkle_pick",
    schema: replySchema(shown.length, settings.picks, settings.limits.reason), call: settings.calls.pick,
  };
}

export async function pickThinkle(input: {
  items: readonly ThinkleCandidate[];
  prompt: string;
  settings: ThinkleSettings;
  generate: Generate;
  shuffle: Shuffle;
  signal: AbortSignal;
}): Promise<ThinklePick> {
  const { settings } = input;
  const shown = input.shuffle(input.items);
  const reply = await input.generate({ ...pickRequest(shown, input.prompt, settings), signal: input.signal });
  const keys = shown.map((_, index) => String(index + 1));
  const parsed = z.strictObject({
    ratings: z.strictObject(Object.fromEntries(keys.map(key => [key, z.int().min(0).max(3)]))),
    picks: z.array(z.int().min(1).max(shown.length)).min(1).max(settings.picks),
    reason: z.string(),
  }).safeParse(JSON.parse(reply));
  if (!parsed.success) throw new ReplyRefused("The pick reply has another shape");
  return {
    picked_by: "model",
    shown: shown.map(item => item.item_id),
    ratings: keys.map(key => parsed.data.ratings[key]!),
    picks: [...new Set(parsed.data.picks)].map(number => shown[number - 1]!.item_id),
    reason: cleanLine(parsed.data.reason, settings.limits.reason),
  };
}
