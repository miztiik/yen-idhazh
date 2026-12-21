/** Which fresh digest items have text the search encoder can read? */
import letter from "@unicode/unicode-15.0.0/General_Category/Letter/regex.mjs";
import number from "@unicode/unicode-15.0.0/General_Category/Number/regex.mjs";
import names from "@unicode/unicode-15.0.0/Names/index.mjs";

export interface SearchableDigestItem {
  item_id: string;
  title: string;
  summary: string;
}

export function searchableTextFor(item: Pick<SearchableDigestItem, "title" | "summary">): string {
  return `${item.title}. ${item.summary}`;
}

export function readableShare(text: string): number {
  let letters = 0;
  let latin = 0;
  let hasNumber = false;
  for (const character of text) {
    if (letter.test(character)) {
      letters++;
      if (names.get(character.codePointAt(0)!)?.startsWith("LATIN")) latin++;
    } else if (number.test(character)) {
      hasNumber = true;
    }
  }
  return letters === 0 ? (hasNumber ? 1 : 0) : latin / letters;
}

export function selectSearchableTexts(
  items: readonly SearchableDigestItem[],
  assist: { min_readable_letter_share: number },
): { selected: { item_id: string; text: string }[]; skippedItemIds: string[] } {
  const threshold = assist.min_readable_letter_share;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new Error("invalid minimum readable letter share");
  }
  const selected: { item_id: string; text: string }[] = [];
  const skippedItemIds: string[] = [];
  for (const item of items) {
    const text = searchableTextFor(item);
    if (readableShare(text) >= threshold) selected.push({ item_id: item.item_id, text });
    else skippedItemIds.push(item.item_id);
  }
  return { selected, skippedItemIds };
}
