/** How do two saved model calls become the ledger's flat call cells? */
import type { Summary } from "@idhazh/common-contracts/schemas/summary";

type Call = NonNullable<Summary["call_1"]>;
const CELLS = ["prefill_ms", "decode_ms", "input_tokens", "output_tokens", "cached_tokens"] as const;

function roundToTwoPlaces(value: number): number {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setFloat64(0, value);
  const high = view.getUint32(0);
  const low = view.getUint32(4);
  const exponent = (high >>> 20) & 0x7ff;
  const significand = (BigInt(high & 0xfffff) << 32n) | BigInt(low)
    | (exponent === 0 ? 0n : 1n << 52n);
  const power = (exponent === 0 ? -1022 : exponent - 1023) - 52;
  let scaled = significand * 100n;
  if (power >= 0) return Number(scaled << BigInt(power)) / 100;
  const divisor = 1n << BigInt(-power);
  const quotient = scaled / divisor;
  const remainder = scaled % divisor;
  if (remainder * 2n > divisor || remainder * 2n === divisor && quotient % 2n === 1n) scaled = quotient + 1n;
  else scaled = quotient;
  return Number(scaled) / 100;
}

function slotCells(slot: "label" | "summary", call: Call | null): Record<string, number | string | null> {
  const cells: Record<string, number | string | null> = { [`${slot}_kind`]: call?.kind ?? null };
  for (const name of CELLS) cells[`${slot}_${name}`] = call?.[name] ?? null;
  cells[`${slot}_cache_pct`] = !call || call.input_tokens === 0 ? null
    : roundToTwoPlaces(100 * call.cached_tokens / call.input_tokens);
  cells[`${slot}_prefill_tokens_per_s`] = !call || call.prefill_ms === 0 ? null
    : roundToTwoPlaces((call.input_tokens - call.cached_tokens) / (call.prefill_ms / 1000));
  cells[`${slot}_decode_tokens_per_s`] = !call || call.decode_ms === 0 ? null
    : roundToTwoPlaces(call.output_tokens / (call.decode_ms / 1000));
  return cells;
}

export function flattenCensusCalls(first: Call | null, second: Call | null) {
  const count = Number(first !== null) + Number(second !== null);
  return {
    model_calls: count === 0 ? null : count,
    ...slotCells("label", first),
    ...slotCells("summary", second),
  };
}
