/** Which item ID does an article's URL key give it? Kept free of Node imports so the site can ask too. */
export const DIGEST_ITEM_ID_PREFIX = "article-";
const HASH_BITS = 80;
const CROCKFORD_BASE32_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const URL_KEY = /^[0-9a-f]{64}$/;

/** Keep the established short suffix without tying a reader's link to a filing label. */
export function deriveDigestItemId(urlKey: string): string {
  if (!URL_KEY.test(urlKey)) throw new Error("A URL key is a lower-case SHA-256");
  const leadingBits = BigInt(`0x${urlKey.slice(0, HASH_BITS / 4)}`);
  let suffix = "";
  for (let shift = HASH_BITS - 5; shift >= 0; shift -= 5) {
    suffix += CROCKFORD_BASE32_ALPHABET.charAt(Number((leadingBits >> BigInt(shift)) & 0x1fn));
  }
  return `${DIGEST_ITEM_ID_PREFIX}${suffix}`;
}
