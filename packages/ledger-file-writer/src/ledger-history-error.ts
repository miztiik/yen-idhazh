/** Which rejected native history data can a caller report without using its rows? */
export class LedgerHistoryReadError extends Error {
  override readonly name: string = "LedgerHistoryReadError";
}

export class LedgerFileDecodeError extends LedgerHistoryReadError {
  override readonly name = "LedgerFileDecodeError";
}
