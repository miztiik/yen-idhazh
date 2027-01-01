/** Which offers does the model keep when it reads the day's headlines in small batches? */
import { z } from "zod";
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { ReplyRefused, type ScreenOffer, type ThinkleScreen } from "./declare-thinkle-contracts";
import type { Generate } from "./generate-thinkle-reply";
import { clipWords, type Shuffle } from "./pick-thinkle";

export function screenRequest(shown: readonly ScreenOffer[], prompt: string, settings: ThinkleSettings) {
  const numbers = shown.map((_, index) => index + 1);
  const headlines = shown.map((offer, index) => `${index + 1}. ${clipWords(offer.title, settings.title_words)}`);
  return {
    system: prompt.trim(), user: untrustedBlock(headlines.join("\n")), name: "thinkle_screen",
    schema: {
      type: "object", additionalProperties: false, required: ["keep"],
      properties: { keep: { type: "array", maxItems: settings.screen.keep, items: { type: "integer", enum: numbers } } },
    },
    call: settings.calls.screen,
  };
}

/** Every list's first, then every list's second, and so on. */
export function takeInTurn<Value>(lists: readonly (readonly Value[])[]): Value[] {
  const longest = Math.max(0, ...lists.map(list => list.length));
  return Array.from({ length: longest }, (_, place) => lists.flatMap(list => list.slice(place, place + 1))).flat();
}

/** What the pick reads: the offers the screen kept, or code's first when it kept none. */
export function offersForPick<Offer extends { item_id: string }>(
  offers: readonly Offer[], kept: readonly string[], most: number,
): Offer[] {
  const offered = new Map(offers.map(offer => [offer.item_id, offer]));
  const chosen = kept.flatMap(id => offered.get(id) ?? []);
  return (chosen.length > 0 ? chosen : offers).slice(0, most);
}

/** Batches in code's order until the screening time is spent; a batch that fails is skipped. */
export async function screenThinkles(input: {
  offers: readonly ScreenOffer[];
  prompt: string;
  settings: ThinkleSettings;
  generate: Generate;
  shuffle: Shuffle;
  signal: AbortSignal;
  now?: () => number;
}): Promise<ThinkleScreen> {
  const { offers, settings, signal } = input;
  const now = input.now ?? Date.now;
  const deadline = now() + settings.screen.minutes * 60_000;
  const kept: string[][] = [];
  let screened = 0;
  let failed = 0;
  for (let at = 0; at < offers.length && now() < deadline; at += settings.screen.batch) {
    const shown = input.shuffle(offers.slice(at, at + settings.screen.batch));
    try {
      const reply = await input.generate({ ...screenRequest(shown, input.prompt, settings), signal });
      const { keep } = z.strictObject({ keep: z.array(z.int().min(1).max(shown.length)).max(settings.screen.keep) })
        .parse(JSON.parse(reply));
      kept.push([...new Set(keep)].map(number => shown[number - 1]!.item_id));
      screened += shown.length;
    } catch (error) {
      if (signal.aborted) throw error;
      failed++;
    }
  }
  if (screened === 0) throw new ReplyRefused("No batch of headlines was screened");
  return { screened, failed_batches: failed, kept: takeInTurn(kept) };
}
