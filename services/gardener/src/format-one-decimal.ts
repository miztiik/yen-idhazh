/** How is a size shown to one decimal place, rounding an exact tie to the even digit as the Python summary does? */

/**
 * `numerator / denominator` to one decimal place, from exact integer arithmetic. `toFixed` rounds a tie up, so 1.25
 * would read 1.3 where the Python summary reads 1.2; a size over 1024 or 1048576 is a tie exactly when it is a quarter
 * of its unit more than a whole one, which is a size a pass can really have.
 */
export function formatOneDecimal(numerator: bigint | number, denominator: bigint | number): string {
  const top = BigInt(numerator);
  const bottom = BigInt(denominator);
  if (bottom <= 0n) throw new RangeError("A size is divided by a unit above zero");
  const scaled = (top < 0n ? -top : top) * 10n;
  let tenths = scaled / bottom;
  const twice = (scaled % bottom) * 2n;
  if (twice > bottom || (twice === bottom && tenths % 2n === 1n)) tenths += 1n;
  return `${top < 0n ? "-" : ""}${tenths / 10n}.${tenths % 10n}`;
}
