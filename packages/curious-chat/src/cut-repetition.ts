/** Where does a reply start saying a sentence it has already said? */

const SENTENCES = new Intl.Segmenter("en", { granularity: "sentence" });
const MARKS = /\[[^\]]*\]/gu;
const ENDED = /[.!?](?:["')\]]|\s|\[[^\]]*\])*$/u;
// Shorter pieces, such as "U.S." before a capital, can recur without the reply looping.
const MIN_WORDS = 4;

/**
 * The reply up to the first finished sentence that repeats an earlier one, citation marks aside;
 * null while none does. A repeat's own leading marks stay: they cite the sentence before it.
 */
export function cutRepetition(reply: string): string | null {
  const said = new Set<string>();
  for (const { segment, index } of SENTENCES.segment(reply)) {
    if (index + segment.length === reply.length && !ENDED.test(segment)) break;
    const words = segment.replace(MARKS, " ").split(/\s+/u).filter(Boolean);
    if (words.length < MIN_WORDS) continue;
    const key = words.join(" ").toLowerCase();
    if (said.has(key)) {
      const marks = /^(?:\s*\[[^\]]*\])*/u.exec(segment)![0];
      return reply.slice(0, index + marks.length).trimEnd();
    }
    said.add(key);
  }
  return null;
}
