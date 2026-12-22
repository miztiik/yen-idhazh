/** Does model text carry an address, or the placeholder the cleaner leaves where it removed one? */
import { LINK_PLACEHOLDER, sanitizeText } from "./sanitize-text";

export function leakedAddress(text: string): string | null {
  if (text.includes(LINK_PLACEHOLDER)) {
    return "output carries sanitized link placeholder";
  }
  if (sanitizeText(text).includes(LINK_PLACEHOLDER)) {
    return "output carries a URL or external address";
  }
  return null;
}
