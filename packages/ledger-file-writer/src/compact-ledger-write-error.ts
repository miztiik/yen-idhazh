/** Which refusals can a compact ledger write or its read-back report? */
export type CompactLedgerWriteRefusal =
  | "planner-ledger"
  | "chunk-refused"
  | "write-too-large"
  | "file-too-large"
  | "read-back";

/** A refusal names closed facts only (a label, a column, a count), never a row's own cells. */
export class CompactLedgerWriteError extends Error {
  override readonly name: string = "CompactLedgerWriteError";
  constructor(readonly reason: CompactLedgerWriteRefusal, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}
