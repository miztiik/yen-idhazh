/** Which one line and exit status does a failed Gardener owner leave, naming no text the process read? */
import { isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { CodePlaceSchema, ErrorTypeSchema } from "@idhazh/common-contracts";
import { GardenerTaskError, UNEXPECTED_FAILURE_CODE } from "./capture-gardener-failure";
import type { GardenerRefusal } from "./declare-gardener-protocol";

export type GardenerFailureReport = {
  readonly line: string;
  // 2 when the run's input, the config or a reply refused it, and 1 when the code itself broke.
  readonly exitCode: 1 | 2;
};

// A JavaScript class can be named with a character the type grammar refuses, `$ZodError` for one. The letters
// and digits are still its name, so they are kept and the grammar is not widened.
export function nameErrorType(error: unknown): string {
  const letters = (error instanceof Error ? error.name : "").replace(/[^A-Za-z0-9_]/g, "");
  const parsed = ErrorTypeSchema.safeParse(/^[0-9]/.test(letters) ? `_${letters}` : letters);
  return parsed.success ? parsed.data : "Error";
}

// The innermost frame of this checkout's own code, as `relative/path.ts:line`; never its message. An error that
// carries no stack, a validation error for one, has no place to name.
function findPlace(error: unknown, root: string): string | undefined {
  if (!(error instanceof Error) || typeof error.stack !== "string") return undefined;
  for (const line of error.stack.split("\n")) {
    const frame = /(\S+\.ts):(\d+):\d+\)?\s*$/.exec(line);
    if (frame === null) continue;
    const file = frame[1]!.replace(/^\(/, "");
    const path = relative(root, file.startsWith("file://") ? fileURLToPath(file) : file).split(sep).join("/");
    if (path.startsWith("..") || isAbsolute(path) || path.split("/").includes("node_modules")) continue;
    const place = CodePlaceSchema.safeParse(`${path}:${frame[2]}`);
    if (place.success) return place.data;
  }
  return undefined;
}

/**
 * A run that was told to stop ends as `CANCELLED`, whichever step the signal reached it in. Otherwise a failure with
 * a name of its own says it by that code, and anything else is a crash, named by the type of what was thrown and
 * the place it was raised in; the unexpected-failure wrapper is looked through to what it wraps.
 * `root` is the checkout the process ran in, so a place is relative to it and never carries a drive or a home folder.
 */
export function reportGardenerFailure(error: unknown, root: string, cancelled = false): GardenerFailureReport {
  if (cancelled) return { line: "CANCELLED", exitCode: 2 };
  if (error instanceof GardenerTaskError && error.code !== UNEXPECTED_FAILURE_CODE) return { line: error.code, exitCode: 2 };
  const thrown = error instanceof GardenerTaskError ? error.cause : error;
  const place = findPlace(thrown, root);
  return { line: `${UNEXPECTED_FAILURE_CODE} ${nameErrorType(thrown)}${place === undefined ? "" : ` at ${place}`}`, exitCode: 1 };
}

/**
 * The line a refused run leaves. A refused config names the committed file and the closed rule it broke, as
 * `CONFIG_REFUSED <file> <rule>`; a refused check names the runner whose evidence it was, when it is one, and the check,
 * as `CHECK_REFUSED <job> <id>`; a push that could not be confirmed names the commit it was pushing, as
 * `UNCONFIRMED <commit>`; every other refusal is its code alone.
 */
export function reportGardenerRefusal(refusal: GardenerRefusal): GardenerFailureReport {
  switch (refusal.code) {
    case "CONFIG_REFUSED":
      return { line: `${refusal.code} ${refusal.declaration.file} ${refusal.declaration.rule}`, exitCode: 2 };
    case "CHECK_REFUSED": {
      const { id, job } = refusal.check;
      return { line: job === null ? `${refusal.code} ${id}` : `${refusal.code} ${job} ${id}`, exitCode: 2 };
    }
    case "UNCONFIRMED":
      return { line: `${refusal.code} ${refusal.candidate_commit}`, exitCode: 2 };
    default:
      return { line: refusal.code, exitCode: 2 };
  }
}
