/** What does one labelling or reference operation answer: an exit code and the lines an operator reads? */

export type Report = Readonly<{ exit_code: 0 | 1 | 2; lines: string[] }>;

/** An input the operator has to correct before anything is written. */
export class RefusedError extends Error {}

export const FIELD_WIDTH = 30;

export function field(label: string, value: string | number): string {
  return `${label.padEnd(FIELD_WIDTH)} ${value}`;
}

export function report(lines: string[], exit_code: Report["exit_code"] = 0): Report {
  return { exit_code, lines };
}

export function quotedList(items: readonly string[]): string {
  return `[${items.map(item => `'${item}'`).join(", ")}]`;
}

/** One decimal place or none, rounding an exact half to even as the committed reports did. */
export function formatShare(value: number, places: 0 | 1): string {
  const exactHalf = places === 0
    ? Number.isInteger(value * 2) && !Number.isInteger(value)
    : Number.isInteger(value * 4) && !Number.isInteger(value * 2);
  if (!exactHalf) return value.toFixed(places);
  const scale = 10 ** places;
  const lower = Math.floor(value * scale);
  return ((lower % 2 === 0 ? lower : lower + 1) / scale).toFixed(places);
}

export function printReport(answer: Report): void {
  const stream = answer.exit_code === 2 ? process.stderr : process.stdout;
  for (const line of answer.lines) stream.write(`${line}\n`);
  process.exitCode = answer.exit_code;
}
