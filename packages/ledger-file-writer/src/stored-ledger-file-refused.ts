/** Why was one stored ledger file refused, in words that never repeat anything the file said? */

export const STORED_LEDGER_FILE_REFUSALS = [
  "file-missing",
  "path-refused",
  "unsupported-container",
  "container-malformed",
  "envelope-mismatch",
  "schema-too-new",
  "location-mismatch",
  "digest-mismatch",
  "unsafe-number",
  "unknown-column",
  "identity-mismatch",
  "row-refused",
] as const;
export type StoredLedgerFileRefusal = (typeof STORED_LEDGER_FILE_REFUSALS)[number];

const MAX_FACTS = 5;

/**
 * `reason` is one closed word. `path` is the caller's own relative path, echoed only when it is a safe path.
 * `facts` hold declared column names, row positions and validator codes, never a cell or a message from the file.
 */
export class StoredLedgerFileRefused extends Error {
  override readonly name = "StoredLedgerFileRefused";
  readonly facts: readonly string[];

  constructor(readonly reason: StoredLedgerFileRefusal, readonly path: string, facts: readonly string[] = []) {
    const shown = facts.slice(0, MAX_FACTS);
    super(`${reason}: ${path}${shown.length === 0 ? "" : ` (${shown.join("; ")})`}`);
    this.facts = shown;
  }
}
