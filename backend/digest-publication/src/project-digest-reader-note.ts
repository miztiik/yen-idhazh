/** Which limits on the source text should the reader know about? */
import type { DigestItem } from "@idhazh/common-contracts/schemas/digest-day";
import { roundToEven } from "./round-to-even";

export interface ReaderNoteSource {
  source_form: DigestItem["source_form"];
  truncated: boolean;
  source_word_count: number | null;
  word_count: number;
}

export function projectDigestReaderNote(article: ReaderNoteSource): string | null {
  const notes: string[] = [];
  if (article.source_form === "abstract") notes.push("This is a summary of the source's abstract.");
  if (article.truncated) {
    const total = article.source_word_count;
    let shareNote = false;
    if (total !== null && total > 0) {
      const share = roundToEven(100 * article.word_count / total);
      if (share >= 1 && share <= 99) {
        notes.push(`We could only read the first ${share} percent of this page.`);
        shareNote = true;
      }
    }
    if (!shareNote) notes.push("We could only read the first part of this page.");
  }
  return notes.length === 0 ? null : notes.join(" ");
}
