/** How are cluster clocks read and written at UTC microsecond precision? */
import { z } from "zod";

const ISO_INSTANT = /^(\d{4}-\d{2}-\d{2})[Tt _](\d{2}:\d{2})(?::(\d{2})(?:[.,](\d+))?)?(?:[Zz]|([+\-\u2212])(\d{2}):?(\d{2}))$/;
const ZERO_OFFSET = /(?:[Zz]|[+\-\u2212]00:?00)$/;
const EPOCH_INSTANT = /^([+-]?)(?=\d|\.\d)(\d*)(\.\d*(?:[eE][+-]?\d+)?)?$/;
const WIRE_INSTANT = new RegExp(`${ISO_INSTANT.source}|${EPOCH_INSTANT.source}`);
const WIRE_UTC = new RegExp(`${ZERO_OFFSET.source}|${EPOCH_INSTANT.source}`);

const MICROS_PER_MILLISECOND = 1_000n;
const MICROS_PER_SECOND = 1_000_000n;
const MICROS_PER_HOUR = 3_600_000_000;
const MICROS_PER_DAY = 24n * BigInt(MICROS_PER_HOUR);
const MILLIS_PER_MINUTE = 60_000;
// These are the Python datetime parser's unit boundary and timedelta's signed range.
const EPOCH_SECONDS_LIMIT = 20_000_000_000n;
const MAX_TIMEDELTA_DAYS = 999_999_999n;
const FIRST_INSTANT = BigInt(Date.parse("0001-01-01T00:00:00Z")) * MICROS_PER_MILLISECOND;
const LAST_INSTANT = BigInt(Date.parse("9999-12-31T23:59:59Z")) * MICROS_PER_MILLISECOND
  + MICROS_PER_SECOND - 1n;

function inDatetimeRange(micros: bigint): boolean {
  return micros >= FIRST_INSTANT && micros <= LAST_INSTANT;
}

function readEpochDigits(digits: string): bigint | undefined {
  if (digits.length < 19) return BigInt(digits);
  // Python's JSON parser uses speedate's signed 64-bit scan, rejecting a negative prefix after wrapping.
  let value = 0n;
  for (const digit of digits) {
    value = BigInt.asIntN(64, value * 10n + BigInt(digit));
    if (value < 0n) return undefined;
  }
  return value;
}

function inferredEpochMicros(value: bigint): bigint {
  return value * (value > EPOCH_SECONDS_LIMIT || value < -EPOCH_SECONDS_LIMIT
    ? MICROS_PER_MILLISECOND
    : MICROS_PER_SECOND);
}

function readEpochMicros(text: string): bigint | undefined {
  const match = EPOCH_INSTANT.exec(text);
  if (!match) return undefined;
  const [, sign, digits = "", decimal] = match;
  const magnitude = readEpochDigits(digits);
  if (magnitude === undefined) return undefined;
  if (decimal === undefined) return inferredEpochMicros(sign === "-" ? -magnitude : magnitude);

  const epoch = Number(text);
  if (!Number.isFinite(epoch)) return undefined;
  const normalized = Math.abs(epoch) > Number(EPOCH_SECONDS_LIMIT) ? epoch / 1_000 : epoch;
  const seconds = Math.floor(normalized);
  const fraction = Math.round((normalized - seconds) * Number(MICROS_PER_SECOND));
  // Python re-applies unit inference to the floored seconds at extreme magnitudes.
  return inferredEpochMicros(BigInt(seconds)) + BigInt(fraction);
}

function readInstantMicros(text: string): bigint | undefined {
  if (typeof text !== "string") return undefined;
  const match = ISO_INSTANT.exec(text);
  if (!match) {
    const epoch = readEpochMicros(text);
    return epoch !== undefined && inDatetimeRange(epoch) ? epoch : undefined;
  }
  const [, day, hourMinute, second = "00", fraction = "", sign, hours = "00", minutes = "00"] = match;
  if (!day || !hourMinute || day.startsWith("0000-") || Number(hours) >= 24 || Number(minutes) >= 60) {
    return undefined;
  }
  const wall = `${day}T${hourMinute}:${second}`;
  const local = new Date(`${wall}Z`);
  if (!Number.isFinite(local.getTime()) || local.toISOString().slice(0, 19) !== wall) return undefined;

  const offset = (sign === "+" ? 1 : -1) * (Number(hours) * 60 + Number(minutes));
  const micros = BigInt(local.getTime() - offset * MILLIS_PER_MINUTE) * MICROS_PER_MILLISECOND
    + BigInt(fraction.slice(0, 6).padEnd(6, "0"));
  return inDatetimeRange(micros) ? micros : undefined;
}

/** Convert an accepted ISO or epoch string to signed microseconds since the Unix epoch. */
export function instantMicros(text: string): bigint {
  const micros = readInstantMicros(text);
  if (micros === undefined) throw new RangeError("An aware UTC instant string is required");
  return micros;
}

/** Write the Python wire spelling: whole seconds or six fractional digits, then Z. */
export function formatInstantMicros(micros: bigint): string {
  if (!inDatetimeRange(micros)) throw new RangeError("Instant is outside the datetime range");
  const fraction = ((micros % MICROS_PER_SECOND) + MICROS_PER_SECOND) % MICROS_PER_SECOND;
  const whole = new Date(Number((micros - fraction) / MICROS_PER_MILLISECOND));
  return `${whole.toISOString().slice(0, 19)}${fraction ? `.${String(fraction).padStart(6, "0")}` : ""}Z`;
}

/** Convert signed hours like Python timedelta, including half-even rounding to microseconds. */
export function hoursToMicros(hours: number): bigint {
  if (!Number.isFinite(hours)) throw new RangeError("Hours must be finite");
  const whole = Math.trunc(hours);
  const fractionalMicros = Math.abs(hours - whole) * MICROS_PER_HOUR;
  const floor = Math.floor(fractionalMicros);
  const remainder = fractionalMicros - floor;
  const increment = remainder > 0.5 || (remainder === 0.5 && floor % 2 !== 0) ? 1 : 0;
  const fraction = BigInt(floor + increment) * (hours < 0 ? -1n : 1n);
  const micros = BigInt(whole) * BigInt(MICROS_PER_HOUR) + fraction;
  if (micros < -MAX_TIMEDELTA_DAYS * MICROS_PER_DAY || micros >= (MAX_TIMEDELTA_DAYS + 1n) * MICROS_PER_DAY) {
    throw new RangeError("Duration is outside the timedelta range");
  }
  return micros;
}

function normalizeInstant(input: z.ZodString) {
  return input
    .refine(text => readInstantMicros(text) !== undefined, {
      message: "An aware UTC instant string is required",
      abort: true,
    })
    .overwrite(text => formatInstantMicros(instantMicros(text)));
}

/** Normalize aware ISO strings and Python's UTC epoch strings to ISO UTC. */
export const UtcInstant = normalizeInstant(z.string().regex(WIRE_INSTANT))
  .describe("Aware instant normalized to UTC.");

/** Require a zero offset for ISO strings; numeric epoch strings already mean UTC. */
export const UtcCutoff = normalizeInstant(z.string().regex(WIRE_INSTANT).regex(WIRE_UTC))
  .describe("Trusted cutoff instant in UTC.");
