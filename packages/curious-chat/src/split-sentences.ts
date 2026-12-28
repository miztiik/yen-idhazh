/** Where does one sentence of a text end and the next begin? */
import nlp from "compromise/one";

/** compromise keeps abbreviations such as "Mr." and "U.S." inside their sentence. */
export function splitSentences(text: string): string[] {
  return (nlp(text).json() as { text: string }[]).map(part => part.text.trim()).filter(Boolean);
}
