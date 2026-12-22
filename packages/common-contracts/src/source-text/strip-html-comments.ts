/** Which spans of source text does the cleaner replace with one space because an HTML comment encloses them? */
const OPEN = "<!--";
const CLOSE = "-->";

// The same spans as /<!--.*?-->/gs, found in one pass. The first close after an opener ends its comment, and an
// opener with no close after it ends the scan, because every later opener would be looking behind the same text.
// The regular expression retried each later opener from scratch, so a page of unclosed openers cost time quadratic
// in its length - a page a stranger writes decides how long the cleaner runs, and the listener serving it is shared.
export function stripHtmlComments(text: string): string {
  let kept = "";
  let from = 0;
  while (true) {
    const open = text.indexOf(OPEN, from);
    if (open === -1) break;
    const close = text.indexOf(CLOSE, open + OPEN.length);
    if (close === -1) break;
    kept += `${text.slice(from, open)} `;
    from = close + CLOSE.length;
  }
  return from === 0 ? text : kept + text.slice(from);
}
