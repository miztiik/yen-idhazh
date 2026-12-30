/** Which story does each sentence of a shown answer take its words from? */
import { isRefusal, MARKS_AFTER_STOP } from "./check-answer";
import { CITATION_MARK, markedNumbers } from "./find-citations";
import { HEADING_LINE, LIST_ITEM } from "./lay-out-answer";
import { shareWords } from "./share-words";
import { splitSentences } from "./split-sentences";
import { contentStems } from "./split-words";

export interface CiteSettings {
  /** A sentence is re-cited only when a story holds this share of its words, rarer words counting more. */
  min_share: number;
  /** A story the model cited stays while its share is this close to the best. */
  margin: number;
}

const FINAL_STOP = /(?:[.!?]["'\u201d\u2019)]*)?$/u;

/**
 * Small models often number the wrong story, so a sentence cites the read story its words come from.
 * `stories` holds each story's title and the summary the model read, in prompt order; `stop` the words that say nothing.
 */
export function citeSentences(
  shown: string, stories: readonly string[], stop: ReadonlySet<string>, settings: CiteSettings,
): string {
  const held = stories.map(story => contentStems(story, stop));
  const sharesOf = shareWords(held);

  const recite = (sentence: string): string => {
    const bare = sentence.replace(CITATION_MARK, " ").replace(/\s+/gu, " ").replace(/ ([.,;:!?])/gu, "$1").trim();
    const words = contentStems(bare, stop);
    // A question or a lead-in ending in a colon states nothing to cite.
    if (words.size === 0 || /[:?]$/u.test(bare) || isRefusal(bare)) return sentence;
    const shares = sharesOf(words);
    const best = Math.max(...shares);
    if (best < settings.min_share) return sentence;
    const written = [...new Set([...sentence.matchAll(CITATION_MARK)].flatMap(mark => markedNumbers(mark[1]!)))];
    // Two sources on one sentence set accounts side by side, so both stay.
    if (written.length > 1) return sentence;
    const close = written.filter(number => (shares[number - 1] ?? 0) >= best - settings.margin);
    const chosen = close.length > 0 ? close : [shares.indexOf(best) + 1];
    if (chosen.length === written.length && chosen.every(number => written.includes(number))) return sentence;
    const marks = chosen.map(number => `[${number}]`).join("");
    return bare.replace(FINAL_STOP, stop => ` ${marks}${stop}`);
  };

  return shown.split("\n").map(line => {
    if (HEADING_LINE.test(line)) return line;
    const bullet = LIST_ITEM.exec(line)?.[0] ?? "";
    const sentences = splitSentences(line.slice(bullet.length)
      .replace(MARKS_AFTER_STOP, (_, end: string, marks: string) => ` ${marks.trim()}${end} `));
    const recited = sentences.map(recite);
    return recited.every((one, at) => one === sentences[at]) ? line : bullet + recited.join(" ");
  }).join("\n");
}
