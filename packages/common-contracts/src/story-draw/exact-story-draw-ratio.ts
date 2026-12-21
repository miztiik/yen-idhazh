/** Keep score-grid edges and quota ties exact until an inherited float is required. */
export function decimalRatio(value: number): readonly [bigint, bigint] {
  const [mantissa, exponent = "0"] = value.toString().split("e");
  const fractional = mantissa!.split(".")[1]?.length ?? 0;
  const n = BigInt(mantissa!.replace(".", ""));
  const power = Number(exponent) - fractional;
  return power >= 0 ? [n * (10n ** BigInt(power)), 1n] : [n, 10n ** BigInt(-power)];
}

export const compareInt = (a: bigint, b: bigint) => a < b ? -1 : a > b ? 1 : 0;
export const ceilInt = (n: bigint, d: bigint) => (n + d - 1n) / d;
export const absInt = (n: bigint) => n < 0n ? -n : n;

export function roundToEven(n: bigint, d: bigint): bigint {
  const q = n / d;
  const twice = (n % d) * 2n;
  return twice > d || (twice === d && q % 2n !== 0n) ? q + 1n : q;
}

export function ratioToFloat(n: bigint, d: bigint): number {
  if (n < 0n) return -ratioToFloat(-n, d);
  if (n === 0n) return 0;
  let magnitude = n.toString(2).length - d.toString(2).length;
  if (magnitude < 0 ? n << BigInt(-magnitude) < d : n < d << BigInt(magnitude)) magnitude--;
  const exponent = Math.max(-1074, magnitude - 52);
  const bits = exponent < 0
    ? roundToEven(n << BigInt(-exponent), d)
    : roundToEven(n, d << BigInt(exponent));
  return Number(bits) * 2 ** exponent;
}
