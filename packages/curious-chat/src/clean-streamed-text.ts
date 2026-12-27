/** What of an answer still being written does a reader see? */

/** Citation marks and emphasis marks go, including a mark not yet closed; the checked answer adds its own. */
export function cleanStreamedText(text: string): string {
  return text
    .replace(/\s*\[[^\]\n]*\]/gu, "")
    .replace(/\s*\[[^\]\n]*$/u, "")
    .replace(/\*\*|__|`/gu, "");
}
