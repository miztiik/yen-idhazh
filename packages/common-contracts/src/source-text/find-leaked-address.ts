/** Does model text carry an address or contact, or the placeholder the cleaner leaves where it removed one? */
import { LINK_PLACEHOLDER, sanitizeText } from "./sanitize-text";

export function leakedAddress(text: string): string | null {
  if (text.includes(LINK_PLACEHOLDER)) {
    return "output carries sanitized link placeholder";
  }
  if (sanitizeText(text).includes(LINK_PLACEHOLDER)) {
    return "output carries a URL, email address or phone number";
  }
  return null;
}
