/** How does Python format a measured binary float at fixed precision? */
export function consoleBandFixed(value: number, precision: number): string {
  if (!Number.isFinite(value)) throw new Error("Cannot format a non-finite measurement");
  const sign = value < 0 || Object.is(value, -0) ? "-" : "";
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(value));
  const bits = view.getBigUint64(0);
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  const significand = exponent === 0 ? fraction : (1n << 52n) | fraction;
  const power = (exponent === 0 ? -1022 : exponent - 1023) - 52;
  let numerator = significand * 10n ** BigInt(precision);
  let result: bigint;
  if (power >= 0) result = numerator << BigInt(power);
  else {
    const denominator = 1n << BigInt(-power);
    result = numerator / denominator;
    numerator %= denominator;
    if (numerator * 2n > denominator || (numerator * 2n === denominator && result % 2n !== 0n)) result++;
  }
  const digits = result.toString().padStart(precision + 1, "0");
  return precision ? `${sign}${digits.slice(0, -precision)}.${digits.slice(-precision)}` : `${sign}${digits}`;
}
