/** What is a topic called from its ranked keywords alone, without the model? */

export function keywordTitle(keywords: readonly string[]): string {
  return keywords.slice(0, 3).join(", ") || "Unnamed topic";
}

const stems = (term: string) => term.toLowerCase().split(/\s+/u).map(word => word.replace(/s$/u, ""));
const squash = (term: string) => term.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").replace(/s$/u, "");

/** A term whose words, or spelling, a higher-ranked term already has adds nothing to a topic's name. */
export function distinctKeywords<T extends { term: string }>(ranked: readonly T[]): T[] {
  return ranked.filter((keyword, index) => !ranked.slice(0, index).some(higher => {
    const seen = new Set(stems(higher.term));
    return squash(higher.term) === squash(keyword.term) || stems(keyword.term).every(word => seen.has(word));
  }));
}
