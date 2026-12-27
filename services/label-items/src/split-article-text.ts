/** How is article text split into words and lines, the way the committed collections were counted? */

// Python's str.split() and str.strip() whitespace, which differs from JavaScript's \s.
const SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const SPACES = new RegExp(`[${SPACE}]+`, "u");
const EDGES = new RegExp(`^[${SPACE}]+|(?<![${SPACE}])[${SPACE}]+$`, "gu");
const LINE_END = /\r\n|[\n\v\f\r\x1c\x1d\x1e\x85\u2028\u2029]/u;

export function splitWords(text: string): string[] {
  return text.split(SPACES).filter(word => word !== "");
}

export function trimText(text: string): string {
  return text.replace(EDGES, "");
}

export function splitLines(text: string): string[] {
  const lines = text.split(LINE_END);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Python's casefold, for the characters that can turn into the ASCII letters these checks look for. */
export function foldCase(text: string): string {
  return text.toLowerCase().replaceAll("\u00df", "ss")
    .replace(/[\u017f\ufb00-\ufb06]/gu, letter => letter.normalize("NFKC").toLowerCase());
}

export function codePointLength(text: string): number {
  return [...text].length;
}

export function compareCodePoints(left: string, right: string): number {
  const a = [...left];
  const b = [...right];
  for (let index = 0; index < a.length && index < b.length; index += 1) {
    const difference = a[index]!.codePointAt(0)! - b[index]!.codePointAt(0)!;
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}
