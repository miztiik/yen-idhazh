/** Where does one sentence of a text end and the next begin? */
import nlp from "compromise/one";

// compromise ends a sentence at these even before a number: "Juror No. 2", "Rs. 400", "Art. 370".
const BEFORE_NUMBER = /\b(?:no|rs|art)\.$/iu;

/** compromise keeps abbreviations such as "Mr." and "U.S." inside their sentence. */
export function splitSentences(text: string): string[] {
  const parts = (nlp(text).json() as { text: string }[]).map(part => part.text.trim()).filter(Boolean);
  const sentences: string[] = [];
  for (const part of parts) {
    const before = sentences.at(-1);
    if (before && BEFORE_NUMBER.test(before) && /^\d/u.test(part)) sentences[sentences.length - 1] = `${before} ${part}`;
    else sentences.push(part);
  }
  return sentences;
}
