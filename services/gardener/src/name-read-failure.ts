/** Which closed word names a read of a committed file that failed: is there nothing to read, or could it not be read? */

// What a missing file, or a folder where the file should be, reports. Any other failure is a file that is there.
const MISSING_CODES = new Set(["ENOENT", "ENOTDIR", "EISDIR"]);

/** `missing` when a read failed because nothing is there to read, `unreadable` for any other failed read. */
export function nameReadFailure(error: unknown): "missing" | "unreadable" {
  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  return MISSING_CODES.has(code) ? "missing" : "unreadable";
}
