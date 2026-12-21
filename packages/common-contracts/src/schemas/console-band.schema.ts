/** What the console band can read from a current or retained publication. */
import { z } from "zod";

export const CONSOLE_BAND_VERSION = "2026-10-11T21:00";

const changelog = [
  { version: "2026-10-11T21:00", change: "Removes months; native ledger indexes own the reachable dates.", why: "Pipelines no longer reads the monthly public projections." },
  { version: "2026-10-11", change: "Adds settings_moved and checker_moved: days a setting or the checker moved.", why: "Item-health cannot see the prompt or the checker; the run record and evals can." },
  { version: "2026-10-02", change: "RouteId gains the route id data-explorer.", why: "Additive: an older payload names five of the six and validates unchanged." },
  { version: "2026-09-23", change: "The two lag readings are fixed at 0 and covers_through is the run's own day.", why: "Every writer files its own day, so no run finds a backlog to fold." },
  { version: "2026-09-09", change: "Earlier changes are in this file's git history.", why: "A changelog says what moved lately; git is the archive." },
];

const digits = "\\p{Decimal_Number}";
const date = `${digits}{4}-${digits}{2}-${digits}{2}`;
const end = "(?![\\s\\S])";
const dateStamp = z.string().regex(new RegExp(`^${date}${end}`, "u"));
const timestamp = z.string().regex(new RegExp(`^${date}T${digits}{2}:${digits}{2}:${digits}{2}Z${end}`, "u"));
const version = z.string().regex(new RegExp(`^${date}(?:T${digits}{2}:${digits}{2}(?::${digits}{2})?)?${end}`, "u"));
const count = z.int().nonnegative();
const health = z.enum(["green", "amber", "red"]);
const routeId = z.enum(["pipelines", "model", "machine", "judgement", "voices", "data-explorer"]);
const path = z.string().regex(new RegExp(`^/[a-z0-9-]+(?:/[a-z0-9-]+)*/${end}`)).max(128);
const inputName = z.string().regex(new RegExp(`^[a-z][a-z0-9_]*(?:\\.[A-Za-z0-9_-]+)?${end}`)).max(64);

// Pydantic counts Unicode code points, not UTF-16 code units.
const text = (min: number, max: number) => z.string().refine(
  value => Array.from(value).length >= min && Array.from(value).length <= max,
  `Must contain ${min} to ${max} characters`,
);
const sentence = text(1, 240);
const run = z.strictObject({ health, label: sentence });
const verdict = z.strictObject({
  date: dateStamp.nullable().default(null),
  sentence,
  health,
  runs: z.array(run).default([]),
  more_runs: count.default(0),
});
const worst = z.strictObject({ id: routeId, label: sentence, href: path, sentence });
const size = z.strictObject({
  bytes: count.nullable().default(null),
  cap_fraction: z.number().nonnegative().nullable().default(null),
  left_mb: z.number().nullable().default(null),
  articles_to_cap: count.nullable().default(null),
  measured_days: count.default(0),
  sentence,
});
const route = z.strictObject({
  id: routeId,
  label: text(1, 64),
  href: path,
  description: sentence,
  worst: text(0, 240).nullable().default(null),
  severity: z.int().min(0).max(3),
  carries: sentence,
});
const settingsMove = z.strictObject({
  date: dateStamp,
  inputs: z.array(inputName).min(1).refine(
    inputs => new Set(inputs).size === inputs.length, "input names must be distinct",
  ),
});
const checkerMove = z.strictObject({ date: dateStamp, score_moved: z.boolean() });

function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a, character => character.codePointAt(0)!);
  const right = Array.from(b, character => character.codePointAt(0)!);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    if (left[index] !== right[index]) return left[index]! - right[index]!;
  }
  return left.length - right.length;
}

function ordered<T extends { date: string }>(
  value: { compared_from: string | null; changes: T[] }, ctx: z.RefinementCtx,
): void {
  const dates = value.changes.map(change => change.date);
  if (dates.some((day, index) => index > 0 && compareCodePoints(dates[index - 1]!, day) >= 0)) {
    ctx.addIssue({ code: "custom", message: "change dates must be distinct and oldest first", path: ["changes"] });
  }
  if (dates.length && (value.compared_from === null || compareCodePoints(dates[0]!, value.compared_from) < 0)) {
    ctx.addIssue({ code: "custom", message: "changes need a comparison start no later than their first date", path: ["compared_from"] });
  }
}

const settingsMoved = z.strictObject({
  compared_from: dateStamp.nullable(),
  changes: z.array(settingsMove).default([]),
}).superRefine(ordered);
const checkerMoved = z.strictObject({
  compared_from: dateStamp.nullable(),
  changes: z.array(checkerMove).default([]),
}).superRefine(ordered);

export const ConsoleBandSchema = z.preprocess(value => {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !Object.hasOwn(value, "months")) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "months"));
}, z.strictObject({
  version: version.default(CONSOLE_BAND_VERSION),
  generated_at: timestamp,
  settings_moved: settingsMoved.nullable().default(null),
  checker_moved: checkerMoved.nullable().default(null),
  verdict,
  worst: worst.nullable().default(null),
  size,
  routes: z.array(route).default([]),
  compaction_lag_days: count.default(0),
  rows_uncompacted: count.default(0),
  covers_through: dateStamp.nullable().default(null),
}).superRefine((value, ctx) => {
  if (value.worst !== null && !value.routes.some(route => route.id === value.worst!.id)) {
    ctx.addIssue({ code: "custom", message: "the worst route is not on the strip", path: ["worst"] });
  }
})).meta({
  version: CONSOLE_BAND_VERSION,
  changelog,
  readCompatibility: "historical months are discarded; absent movement, lag, coverage, and optional nested fields take their recorded defaults",
});
