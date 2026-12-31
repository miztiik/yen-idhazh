/** Which machinery an injection needs does the cleaner remove from source text, leaving prose as written? */
import { ADDRESS_PATTERN } from "./declare-address-pattern";
import { ENCODED_BLOB } from "./declare-encoded-blob";
import { INVISIBLE_CHARACTERS } from "./declare-invisible-characters";
import { UNTRUSTED_MARKER_PATTERN } from "./declare-untrusted-fence";
import { removeChatControl } from "./remove-chat-control";
import { replaceContacts } from "./replace-contacts";
import { stripHtmlComments } from "./strip-html-comments";

export const LINK_PLACEHOLDER = "[link]" as const;
export const BLOB_PLACEHOLDER = "[omitted]" as const;

const invisible = new RegExp(`[${INVISIBLE_CHARACTERS}]`, "gu");

export function sanitizeText(text: string): string {
  const withoutMachinery = removeChatControl(
    stripHtmlComments(text)
      .replace(invisible, "")
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, " ")
      .replace(UNTRUSTED_MARKER_PATTERN, " "),
  );
  const withoutAddresses = withoutMachinery
    .replace(ADDRESS_PATTERN, LINK_PLACEHOLDER)
    .replace(ENCODED_BLOB, BLOB_PLACEHOLDER);
  return replaceContacts(withoutAddresses, LINK_PLACEHOLDER)
    .replace(/[^\S\n]+/gu, " ")
    .split("\n")
    .map(line => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
