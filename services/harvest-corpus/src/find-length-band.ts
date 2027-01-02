/** Which source-length bucket does an article's text fall in? */

// The digest's source-word breaks, so a bucket agrees with the source words item health records.
const WORD_BREAKS = /[\p{White_Space}\u001c-\u001f]+/u;

export type LengthBandEdges = readonly [number, number];

/** 0 short, 1 medium, 2 long; without edges every article is in one bucket. */
export function findLengthBand(text: string, edges: LengthBandEdges | undefined): number {
  if (edges === undefined) return 0;
  const words = text.split(WORD_BREAKS).filter(Boolean).length;
  return edges.filter(edge => words > edge).length;
}
