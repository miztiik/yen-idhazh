/** Which form of a thinkle's text is plain enough to publish? */
import { leakedAddress } from "@idhazh/common-contracts/source-text";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import type { ThinkleDraft } from "./declare-thinkle-contracts";

const PLAIN = /^[\x20-\x7e]+$/;
const HANDLE_OR_TAG = /(?:^|[\s(])[@#]\w/;
// A bare domain name, which the address pattern misses.
const DOMAIN = /\b(?:[a-z0-9-]+\.)+(?:com|net|org|info|biz|xyz|top|io|ai|co|example|test|invalid)\b/i;

/** The line with typographic marks made plain, or null when it cannot be published. */
export function cleanLine(text: string, maxChars: number): string | null {
  const plain = text.normalize("NFKC")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201c\u201d\u2033]/g, "\"")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  if (plain === "" || plain.length > maxChars || !PLAIN.test(plain)) return null;
  if (leakedAddress(plain) !== null || DOMAIN.test(plain) || HANDLE_OR_TAG.test(plain)) return null;
  return plain;
}

/** A draft whose title or lines fail is refused; a hidden line that fails is dropped. */
export function cleanDraft(draft: ThinkleDraft, limits: ThinkleSettings["limits"]): ThinkleDraft | null {
  const title = cleanLine(draft.title, limits.title);
  const a = cleanLine(draft.a, limits.a);
  const b = cleanLine(draft.b, limits.b);
  if (title === null || a === null || b === null) return null;
  return { item_id: draft.item_id, title, a, b, hidden: cleanLine(draft.hidden, limits.hidden) ?? "" };
}
