/** How is an unknown failure made safe for its item-health detail cell? */
import { ASCII_SPELLINGS } from "./ascii-spellings";
import { ItemHealthDetailSchema } from "./schemas/item-health-row.schema";
import { sanitizeText } from "./source-text/sanitize-text";

const UNSPECIFIED = "unspecified failure";
const LOW_COMBINING_MARK = "\u0334";
const HIGH_COMBINING_MARK = "\u0345";

function hasCombiningClass(character: string): boolean {
  // A class-zero character blocks canonical reordering; nonzero classes do not.
  return `${HIGH_COMBINING_MARK}${character}${LOW_COMBINING_MARK}`
    .normalize("NFD").startsWith(LOW_COMBINING_MARK);
}

export function foldItemHealthDetail(text: string): string {
  let cleaned = sanitizeText(text);
  while (/^[=+\-@\t\r]/.test(cleaned)) cleaned = cleaned.slice(1).trimStart();

  const collapsed = cleaned.trim().split(/\s+/u).filter(Boolean).join(" ");
  const spelled = Array.from(collapsed, character => ASCII_SPELLINGS[character] ?? character).join("");
  const unmarked = Array.from(spelled.normalize("NFKD"))
    .filter(character => !hasCombiningClass(character)).join("");
  const ascii = unmarked.replace(/[^\x20-\x7e]+/g, "?").trim();
  const ceiling = ItemHealthDetailSchema.maxLength;
  if (ceiling === null) throw new Error("Item health detail has no maximum length");
  return ascii.slice(0, ceiling).trim() || UNSPECIFIED.slice(0, ceiling);
}
