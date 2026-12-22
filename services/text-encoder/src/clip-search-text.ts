/** How is one text cut to the length the search process admits? */

// Array.from walks code points, so a surrogate pair is never split. A text whose UTF-16 length is within the limit is
// within it in code points too, but not the reverse, and the process counts code points.
export function clipSearchText(text: string, limit: number): string {
  return text.length <= limit ? text : Array.from(text).slice(0, limit).join("");
}
