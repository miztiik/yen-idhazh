/** How does one event reach the run log and the console? */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { loadRunLogSettings } from "./load-run-log-settings";
import { writeLogLine } from "./write-log-line";

// The file that keeps every event of a job. A job names it where it uploads it, and a process whose output another
// process reads gets none, so each event is kept once.
export const RUN_LOG_ENV = "IDHAZH_RUN_LOG";

/** Keep the whole event in the run log and print its console line. */
export function writeEventLine(event: unknown, whole?: string): void {
  writeLogLine(recordEventLine(event, whole));
}

/**
 * Append the whole event to the run log, where one is named, and return the line the console shows, for a caller
 * that decorates the line or prints it on stdout. A line is shortened only once the run log holds it whole.
 */
export function recordEventLine(event: unknown, whole: string = JSON.stringify(event), root: string = process.cwd()): string {
  const path = process.env[RUN_LOG_ENV];
  if (!path) return whole;
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${whole}\n`, "utf8");
  } catch { return whole; }
  const settings = loadRunLogSettings(root);
  return settings?.console === "short" ? shortenEvent(event, settings.short_omits) ?? whole : whole;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// An event's time and type, then its data, then the rest of its envelope, without omitted or empty fields.
function shortenEvent(event: unknown, omits: readonly string[]): string | undefined {
  if (!isRecord(event) || typeof event.specversion !== "string") return undefined;
  const { data, time, type, ...envelope } = event;
  if (!isRecord(data)) return undefined;
  const head = Object.entries({ time, type }).filter(([name]) => !omits.includes(name));
  const fields = [
    ...head,
    ...Object.entries(data).filter(([name]) => !omits.includes(`data.${name}`)),
    ...Object.entries(envelope).filter(([name]) => !omits.includes(name)),
    // The envelope's time and type win over data fields of the same name.
    ...head,
  ];
  return JSON.stringify(Object.fromEntries(fields.filter(([, value]) => value !== null)));
}
