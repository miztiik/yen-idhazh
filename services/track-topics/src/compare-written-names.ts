/** How is a written name compared with another name or a phrase? */

const MAX_NAME_CHARS = 200;

export const unaccent = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "");

/** A written name as names compare: unaccented, lower case, without possessives, dots or a leading "the". */
export function normalizeName(text: string): string {
  return unaccent(text).toLowerCase().replace(/[\u2019]/g, "'").replace(/'s(?![\p{L}\p{N}])/gu, "")
    .replace(/_/g, " ").replace(/\./g, "").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replace(/\s+/g, " ").replace(/^the /, "").slice(0, MAX_NAME_CHARS);
}

/** Whether `whole` holds `part` as whole words. */
export const within = (part: string, whole: string) => ` ${whole} `.includes(` ${part} `);

// English compass and qualifier words that make another place of a name, and the first words of Indian states that
// share a last word ("Uttar Pradesh", "Madhya Pradesh"): part of how names are written, not a preference.
const QUALIFIERS = new Set(("north south east west northern southern eastern western central new upper lower inner outer "
  + "greater uttar madhya himachal andhra arunachal").split(" "));
// Qualified names of the very place their last word names.
const SAME_PLACE = new Set(["new delhi"]);

/** Whether `whole` holds `part` as a name of its own: "north korea" holds no "korea", which is another place. */
export function holdsName(part: string, whole: string): boolean {
  const padded = ` ${whole} `;
  for (let at = padded.indexOf(` ${part} `); at >= 0; at = padded.indexOf(` ${part} `, at + 1)) {
    const before = padded.slice(0, at);
    const word = before.slice(before.lastIndexOf(" ") + 1);
    if (!QUALIFIERS.has(word) || SAME_PLACE.has(`${word} ${part}`)) return true;
  }
  return false;
}
