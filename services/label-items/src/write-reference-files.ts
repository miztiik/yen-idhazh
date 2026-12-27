/** How are the reference collections' files written, byte for byte as their readers hashed them? */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { canonicalSimilarityJson, jsonFloat } from "@idhazh/common-contracts/similarity-judge/canonical-json";

// The settings these files record that are fractions: a whole value still prints with its decimal point.
const FRACTIONS = new Set([
  "prose_line_ratio_min", "boilerplate_ratio_max", "corroboration_ratio_max", "backoff_initial_seconds",
  "backoff_multiplier", "request_timeout_seconds", "repeat_min_share", "max_removed_share", "fragment_ratio_min",
  "near_duplicate_jaccard", "request_delay_seconds",
]);

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function keepFractions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(keepFractions);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key, FRACTIONS.has(key) && typeof entry === "number" ? jsonFloat(entry) : keepFractions(entry),
  ]));
}

/** Two-space indented, sorted, ASCII and newline-terminated. */
export function canonicalJson(value: unknown): string {
  return canonicalSimilarityJson(keepFractions(value), true);
}

/** One line of a JSON Lines file, spaced as `json.dumps(sort_keys=True)` spaces it. */
export function jsonLine(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(jsonLine).join(", ")}]`;
  if (typeof value !== "object" || value === null) return ascii(JSON.stringify(value));
  const entries = Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return `{${entries.map(([key, entry]) => `${ascii(JSON.stringify(key))}: ${jsonLine(entry)}`).join(", ")}}`;
}

function ascii(text: string): string {
  return text.replace(/[\u007f-\uffff]/g, letter => `\\u${letter.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export async function writeAtomically(path: string, body: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, body, { flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** `path` relative to `root`, POSIX-separated; refused when it leaves the root. */
export function pathUnder(root: string, path: string): string {
  const inside = relative(resolve(root), resolve(path));
  if (inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error("the path is outside the checkout");
  }
  return inside.split(sep).join("/");
}

export function shownPath(root: string, path: string): string {
  try {
    return pathUnder(root, path);
  } catch {
    return resolve(path).split(sep).join("/");
  }
}
