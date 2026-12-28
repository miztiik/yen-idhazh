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
