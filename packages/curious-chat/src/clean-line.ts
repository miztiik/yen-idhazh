/** How does text that may come from a web page read as one clean line? */
import { sanitizeText } from "@idhazh/common-contracts/source-text/sanitize-text";

/** Cleaned first, then joined, so fetched words can write neither a new story nor a new question. */
export const cleanLine = (text: string) => sanitizeText(text).replace(/\s+/gu, " ").trim();
