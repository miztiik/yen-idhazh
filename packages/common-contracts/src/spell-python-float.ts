/** Spell binary64 values for JSON evidence originally serialized by Python. */
export function pythonFloat(value: number): string {
  if (!Number.isFinite(value)) throw new Error("Cannot serialize a non-finite Python float");
  if (value === 0) return Object.is(value, -0) ? "-0.0" : "0.0";
  const [significand, power] = Math.abs(value).toString().split("e");
  const [whole, decimal = ""] = significand!.split(".");
  const raw = whole + decimal;
  const digits = raw.replace(/^0+/, "").replace(/0+$/, "");
  const exponent = Number(power ?? 0) + whole!.length - (raw.length - raw.replace(/^0+/, "").length) - 1;
  const sign = value < 0 ? "-" : "";
  if (exponent < -4 || exponent >= 16) {
    const fraction = digits.length > 1 ? `.${digits.slice(1)}` : "";
    return `${sign}${digits[0]}${fraction}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
  }
  if (exponent < 0) return `${sign}0.${"0".repeat(-exponent - 1)}${digits}`;
  const split = exponent + 1;
  return split >= digits.length
    ? `${sign}${digits.padEnd(split, "0")}.0`
    : `${sign}${digits.slice(0, split)}.${digits.slice(split)}`;
}
