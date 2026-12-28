/** Does a text name a web address, or a domain a reader could type? */
import { leakedAddress } from "@idhazh/common-contracts/source-text/find-leaked-address";

// A bare domain name, which the address pattern misses.
const DOMAIN = /\b(?:[a-z0-9-]+\.)+(?:com|net|org|info|biz|xyz|top|example|test|invalid)\b/iu;

export const namesAddress = (text: string) => leakedAddress(text) !== null || DOMAIN.test(text);
