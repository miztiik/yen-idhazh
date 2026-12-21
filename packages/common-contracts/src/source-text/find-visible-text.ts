/** Does a text hold anything the cleaner leaves behind? */
import { sanitizeText } from "./sanitize-text";

// A text of whitespace, invisible characters, controls, chat tokens and comments is empty once cleaned, so a reader and
// an extractor meet nothing in it.
export function holdsVisibleText(text: string): boolean {
  return sanitizeText(text) !== "";
}
