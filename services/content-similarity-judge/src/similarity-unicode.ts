/** Match the Unicode 15 rules of the Council's Python 3.12 producer. */

export const WORD = "\\p{L}\\p{N}_";
export const DECIMAL = "\\p{Nd}";
export const SPACE = "\\u0009-\\u000d\\u001c-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";

// Bun 1.3.13 normalizes and cases with ICU Unicode 15, but its regex engine recognizes
// later letters and digits. These are the excess ranges from a scalar-by-scalar comparison.
const NEWER_WORDS = `
88f c5c cdc 1c89-1c8a a7cb-a7cf a7d2 a7d4 a7da-a7dc a7f1 105c0-105f3 10940-10959
10d40-10d65 10d6f-10d85 10ec2-10ec7 11380-11389 1138b 1138e 11390-113b5 113b7 113d1
113d3 116d0-116e3 11bc0-11be0 11bf0-11bf9 11db0-11ddb 11de0-11de9 13460-143fa
16100-1611d 16130-16139 16d40-16d6c 16d70-16d79 16ea0-16eb8 16ebb-16ed3 16ff2-16ff6
187f8-187ff 18cff 18d09-18d1e 18d80-18df2 1ccf0-1ccf9 1e5d0-1e5ed 1e5f0-1e5fa
1e6c0-1e6de 1e6e0-1e6e2 1e6e4-1e6e5 1e6e7-1e6ed 1e6f0-1e6f4 1e6fe-1e6ff
2b73a-2b73f 2cea2-2cead 2ebf0-2ee5d 323b0-33479`;
const extra = NEWER_WORDS.trim().split(/\s+/).map(range =>
  range.split("-").map(point => `\\u{${point}}`).join("-")).join("");
const newerWords = new RegExp(`[${extra}]`, "gu");
const alnum = /[\p{L}\p{N}]/u;
// For headline parsing a previously unassigned code point was a nonspace delimiter,
// not whitespace that could attach a scale word to a number.
export const unicode15Words = (text: string) => text.replace(newerWords, "\ufffd");
export const containsPublishedAlnum = (text: string) => alnum.test(unicode15Words(text));

export function requireSimilarityUnicode(): void {
  if (process.versions.unicode !== "15.0") {
    throw new Error("Similarity preparation needs Unicode 15.0 to match the Council's published scoring rules");
  }
}

const cherokee = /[\u13a0-\u13f5\u13f8-\u13fd\uab70-\uabbf]/u;
export function publishedCasefold(text: string): string {
  if (/^[\x00-\x7f]*$/.test(text)) return text.toLowerCase();
  return [...text.normalize("NFKC")].map(char => {
    if (char === "\u0131") return char;
    if (char === "\u1e9e") return "ss";
    return cherokee.test(char) ? char.toUpperCase() : char.toUpperCase().toLowerCase();
  }).join("");
}
