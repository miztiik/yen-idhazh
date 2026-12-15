/** Which runs of characters does the cleaner treat as an encoded blob? */
// Forty or more characters of the base64 alphabet, with their padding, that no letter, digit or underscore touches
// on the left. Shorter runs stay: a word or an identifier is not a payload.
export const ENCODED_BLOB = /(?<![\p{L}\p{N}_])[A-Za-z0-9+/]{40,}={0,2}/gu;
