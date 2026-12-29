/** Which story does each sentence of a shown answer take its words from? */
import { isRefusal, MARKS_AFTER_STOP } from "./check-answer";
import { CITATION_MARK, markedNumbers } from "./find-citations";
import { LIST_ITEM } from "./lay-out-answer";
import { splitSentences } from "./split-sentences";
import { splitWords, stemWord } from "./split-words";

export interface CiteSettings {
  /** A sentence is re-cited only when a story holds this share of its words, rarer words counting more. */
  min_share: number;
  /** A story the model cited stays while its share is this close to the best. */
  margin: number;
}

const FINAL_STOP = /(?:[.!?]["'\u201d\u2019)]*)?$/u;

/**
 * Small models often number the wrong story, so a sentence cites the read story its words come from.
 * `stories` holds each story's title and summary in prompt order; `stop` the words that say nothing.
 */
export function citeSentences(
  shown: string, stories: readonly string[], stop: ReadonlySet<string>, settings: CiteSettings,
): string {
  const stemsOf = (text: string) => new Set(splitWords(text)
    .filter(word => !stop.has(word.text) && (word.text.length > 2 || /\d/u.test(word.text)))
    .map(word => stemWord(word.text)));
  const held = stories.map(stemsOf);
  const weightOf = (stem: string) => Math.log(1 + held.length / (1 + held.filter(one => one.has(stem)).length));

  const recite = (sentence: string): string => {
    const bare = sentence.replace(CITATION_MARK, " ").replace(/\s+/gu, " ").replace(/ ([.,;:!?])/gu, "$1").trim();
    const words = [...stemsOf(bare)];
    const total = words.reduce((sum, stem) => sum + weightOf(stem), 0);
    if (total === 0 || bare.endsWith(":") || isRefusal(bare)) return sentence;
    const shares = held.map(one => words.reduce((sum, stem) => sum + (one.has(stem) ? weightOf(stem) : 0), 0) / total);
    const best = Math.max(...shares);
    if (best < settings.min_share) return sentence;
    const written = [...new Set([...sentence.matchAll(CITATION_MARK)].flatMap(mark => markedNumbers(mark[1]!)))];
    const close = written.filter(number => (shares[number - 1] ?? 0) >= best - settings.margin);
    const chosen = close.length > 0 ? close : [shares.indexOf(best) + 1];
    if (chosen.length === written.length && chosen.every(number => written.includes(number))) return sentence;
    const marks = chosen.map(number => `[${number}]`).join("");
    return bare.replace(FINAL_STOP, stop => ` ${marks}${stop}`);
  };

  return shown.split("\n").map(line => {
    const bullet = LIST_ITEM.exec(line)?.[0] ?? "";
    const sentences = splitSentences(line.slice(bullet.length)
      .replace(MARKS_AFTER_STOP, (_, end: string, marks: string) => ` ${marks.trim()}${end} `));
    const recited = sentences.map(recite);
    return recited.every((one, at) => one === sentences[at]) ? line : bullet + recited.join(" ");
  }).join("\n");
}
