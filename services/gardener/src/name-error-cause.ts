/** What type is an error, and where in the Gardener's own code was it raised, without reading what it said? */
import { fileURLToPath } from "node:url";
import { CodePlaceSchema, ErrorTypeSchema } from "@idhazh/common-contracts";

// An exception's message can carry a ledger row, and a row can hold text fetched from the open web, so only its
// type and the innermost line of this package's own code it passed through are kept. They are code.
export type ErrorCauseNamed = Readonly<{ error: string | null; where: string | null }>;

// The folder this file sits in is the package's source, and every place is named from the package folder: `src/x.ts:42`.
const SOURCE_ROOT = normalizeFolder(fileURLToPath(new URL(".", import.meta.url)));
const PACKAGE_FOLDER = "src/";
// One stack frame, as Bun and V8 print it: `at`, an optional function name and a `file:line:column` location.
// The message line that opens a stack is never read as a frame.
const FRAME_LOCATION = /^\s+at\s+(?:[^\n]*?\()?((?:file:\/\/)?[^()\s]+\.ts):(\d+):\d+\)?\s*$/;

function normalizeFolder(path: string): string {
  const slashed = path.replaceAll("\\", "/");
  const folder = slashed.endsWith("/") ? slashed : `${slashed}/`;
  return process.platform === "win32" ? folder.toLowerCase() : folder;
}

// A JavaScript class name can hold `$` (`$ZodError`), which the closed grammar of an error type refuses, so
// the name is cleaned to the grammar rather than the grammar widened to the name.
function typeNameOf(error: unknown): string {
  const named = typeof error === "object" && error !== null && "constructor" in error
    ? (error as { constructor?: { name?: unknown } }).constructor?.name
    : undefined;
  const cleaned = (typeof named === "string" ? named : "").replaceAll(/[^A-Za-z0-9_]/g, "").slice(0, 128);
  const safe = /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
  return ErrorTypeSchema.safeParse(safe).success ? safe : "ThrownValue";
}

function placeOf(error: unknown): string | null {
  const stack = error instanceof Error ? error.stack : undefined;
  if (typeof stack !== "string") return null;
  for (const line of stack.split("\n")) {
    const found = FRAME_LOCATION.exec(line);
    if (found === null) continue;
    const [, location = "", number = ""] = found;
    const path = location.startsWith("file://") ? fileURLToPath(location) : location;
    const comparable = process.platform === "win32" ? path.replaceAll("\\", "/").toLowerCase() : path.replaceAll("\\", "/");
    if (!comparable.startsWith(SOURCE_ROOT)) continue;
    const place = `${PACKAGE_FOLDER}${path.replaceAll("\\", "/").slice(SOURCE_ROOT.length)}:${number}`;
    // A frame whose file name leaves the grammar is passed over, so no unusual name can reach an event.
    if (CodePlaceSchema.safeParse(place).success) return place;
  }
  return null;
}

/** The type of `error` and the innermost place in this package it passed through; both null for no error. */
export function nameErrorCause(error: unknown): ErrorCauseNamed {
  if (error === null || error === undefined) return { error: null, where: null };
  return { error: typeNameOf(error), where: placeOf(error) };
}
