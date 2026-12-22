/** How large can one parquet-wasm write call be before wasm32 runs out of linear memory? */
import { CompactLedgerWriteError } from "../compact-ledger-write-error";

// wasm32 addresses 2^32 bytes of linear memory whatever the host has, so this is a limit of the engine's target.
export const WASM32_MEMORY_BYTES = 2 ** 32;
// Measured wasm memory after one write per Arrow byte written: 2.00 (4 numeric columns), 2.00 (14 text columns),
// 2.01 (3 long-text columns), 2.18 (151 mixed columns, 24,000 rows) and 2.05 (151 mixed columns, 300,000 rows, 0.4 GiB
// of Arrow data). Rounded up. The 4 GiB end is extrapolated from these, not reached.
export const WASM_BYTES_PER_ARROW_BYTE = 2.2;
// Measured wasm bytes per cell: 12.1 (numeric), 20.7 (151 mixed columns), 40.6 (14 columns of ids, hashes and slugs).
// A cell count under-protects long text (1,460 bytes per cell measured), which the byte limit above catches.
export const WASM_BYTES_PER_CELL = 41;
export const MAX_ARROW_BYTES_PER_WRITE_CALL = Math.floor(WASM32_MEMORY_BYTES / WASM_BYTES_PER_ARROW_BYTE);
export const MAX_CELLS_PER_WRITE_CALL = Math.floor(WASM32_MEMORY_BYTES / WASM_BYTES_PER_CELL);

export type WriteLimits = Readonly<{ maxCells: number; maxArrowBytes: number }>;

/** A caller may only lower the engine's limits, for its own memory budget. */
export function resolveWriteLimits(requested: Partial<WriteLimits> = {}): WriteLimits {
  const lowered = (name: string, value: number | undefined, engine: number) => {
    if (value === undefined) return engine;
    if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`${name} must be a positive safe integer`);
    return Math.min(value, engine);
  };
  return {
    maxCells: lowered("maxCells", requested.maxCells, MAX_CELLS_PER_WRITE_CALL),
    maxArrowBytes: lowered("maxArrowBytes", requested.maxArrowBytes, MAX_ARROW_BYTES_PER_WRITE_CALL),
  };
}

export function refuseOversizeCells(cells: number, limits: WriteLimits): void {
  if (cells > limits.maxCells) {
    throw new CompactLedgerWriteError("write-too-large", `a single Parquet write of ${cells} cells exceeds the limit of ${limits.maxCells}`);
  }
}

export function refuseOversizeArrowBytes(arrowBytes: number, limits: WriteLimits): void {
  if (arrowBytes > limits.maxArrowBytes) {
    throw new CompactLedgerWriteError("write-too-large", `a single Parquet write of ${arrowBytes} Arrow bytes exceeds the limit of ${limits.maxArrowBytes}`);
  }
}
