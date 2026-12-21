/** What text does a string hold once it is read as HTML and its character references are decoded? */
import { parseHTML } from "linkedom";
import { sanitizeText } from "@idhazh/common-contracts/source-text";

// A title or a byline is read as HTML before it is cleaned, so a character written as a reference exists only after
// this read. Cleaning and measuring share it, so the two cannot disagree about which text a reader gets.
export function decodeHtmlText(raw: string): string {
  return parseHTML(`<html><body>${sanitizeText(raw)}</body></html>`).document.body.innerText;
}
