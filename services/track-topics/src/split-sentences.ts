/** Where does each sentence of a model's text end? */
import nlp from "compromise";

export function splitSentences(text: string): string[] {
  // compromise treats the "Rs." before an amount as the end of a sentence.
  return nlp(text.replace(/\bRs\.(?=\s*\d)/gu, "Rs")).sentences().out("array");
}
