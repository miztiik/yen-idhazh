/** How are the report's numbers, times and machine names written out? */

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const oneDecimal = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const count = (value: number) => whole.format(Math.round(value));
export const decimal = (value: number) => oneDecimal.format(value);
export const signed = (value: number) => Math.round(value) > 0 ? `+${count(value)}` : count(value);
/** A cost in missed repeats: one decimal only when a small value needs it. */
export const amount = (value: number) => value >= 100 || Math.abs(value - Math.round(value)) < 0.05 ? count(value) : decimal(value);
export const seconds = (value: number) => `${count(value)} s`;
export const span = ({ low, high }: { low: number; high: number }) =>
  count(low) === count(high) ? count(low) : `${count(low)} to ${count(high)}`;

export function duration(totalSeconds: number) {
  const minutes = Math.round(totalSeconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function utcDate(instant: string) {
  const at = new Date(instant);
  return Number.isNaN(at.getTime()) ? instant : `${at.toISOString().slice(0, 10)}`;
}

export function utcTime(instant: string | null) {
  if (instant === null) return "time unknown";
  const at = new Date(instant);
  return Number.isNaN(at.getTime()) ? instant : `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** "AMD EPYC 7763 64-Core Processor" is "EPYC 7763". */
export const shortCpu = (model: string) => model
  .replace(/\((?:R|TM)\)/giu, "").replace(/\s@\s.*$/u, "").replace(/\s\d+-Core Processor$/iu, "")
  .replace(/\b(AMD|Intel|CPU|Platinum|Processor)\b/giu, "").replace(/\bXEON\b/gu, "Xeon").replace(/\s+/gu, " ").trim();
