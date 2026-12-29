/** What did each finished stage of one answer find, in the words the reader reads? */
export interface StageFindings {
  rewrite: string | null;
  /** Candidate stories retrieval found. */
  found: number | null;
  /** Stories kept for the model to read. */
  kept: number;
  /** Words of the finished draft. */
  drafted: number | null;
}

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function listFinishedSteps({ rewrite, found, kept, drafted }: StageFindings): string[] {
  return [
    rewrite ? `Searched for "${rewrite}"` : null,
    found === null ? null : `Found ${counted(found, "story", "stories")}`,
    kept === 0 ? null : `Kept the closest ${kept}`,
    drafted === null ? null : `Wrote a draft of ${counted(drafted, "word", "words")}`,
  ].filter((line) => line !== null);
}
