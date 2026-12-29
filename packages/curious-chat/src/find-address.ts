/** Which web addresses does a text name, and how does it read without them? */
import { leakedAddress } from "@idhazh/common-contracts/source-text/find-leaked-address";
import { LINK_PLACEHOLDER, sanitizeText } from "@idhazh/common-contracts/source-text/sanitize-text";

const ENDING = "(?:com|net|org|info|biz|xyz|top|example|test|invalid)";
// A bare domain name, which the address pattern misses.
const DOMAIN = new RegExp(String.raw`\b(?:[a-z0-9-]+\.)+${ENDING}\b`, "iu");
// The label before the ending stays, so "Amazon.com" reads as "Amazon"; a path, query or port goes.
const NAMED_DOMAIN = new RegExp(
  String.raw`\b(?:[a-z0-9-]+\.)*([a-z0-9-]+)\.${ENDING}\b`
  + String.raw`(?:[\/?#](?:[^\s"'<>()\[\]]*[^\s"'<>()\[\].,;:!?])?|:\d+)?`, "giu");

export const namesAddress = (text: string) => leakedAddress(text) !== null || DOMAIN.test(text);

/** A story can plant a link, so none is shown: a reader could type it. */
export function withoutAddresses(text: string): string {
  return sanitizeText(text).replaceAll(LINK_PLACEHOLDER, "").replace(NAMED_DOMAIN, "$1").replace(/\(\s*\)/gu, "");
}
