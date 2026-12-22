/** Does each word the writer can say become one period refusal, and is an error that is no refusal left alone? */
import { expect, setDefaultTimeout, test } from "bun:test";
import { CompactLedgerWriteError, verifyCompactLedgerFile } from "../src";
import { refusalOfError } from "../src/maintenance/refusal-of-error";
import { refuseOversizeCells, resolveWriteLimits } from "../src/parquet/wasm-write-limits";

// Verifying bytes compiles the wasm engine, which a saturated host needs more than the package's 30 s for.
setDefaultTimeout(60_000);

async function thrownBy(run: () => unknown): Promise<unknown> {
  try { await run(); } catch (error) { return error; }
  throw new Error("expected the call to throw");
}

test("a writer word the data causes keeps its own word, one the caller causes is write-refused, and no other error is a refusal", async () => {
  const overCells = await thrownBy(() => refuseOversizeCells(5, resolveWriteLimits({ maxCells: 4 })));
  const notAFile = await thrownBy(() => verifyCompactLedgerFile(new Uint8Array(32), {
    columns: [], contentSha256: "0".repeat(64), groupRows: [],
    envelope: { ledger: "seen", covers: "2026", period: "yearly", fileId: "file", unitId: "unit" },
  }));

  expect(refusalOfError(overCells)).toMatchObject({ reason: "write-too-large", path: null });
  expect(refusalOfError(notAFile)).toMatchObject({ reason: "read-back", path: null });
  expect(refusalOfError(new CompactLedgerWriteError("file-too-large", "a limit"))).toMatchObject({ reason: "file-too-large" });
  for (const reason of ["planner-ledger", "chunk-refused"] as const) {
    expect(refusalOfError(new CompactLedgerWriteError(reason, "a refusal")), reason).toMatchObject({ reason: "write-refused" });
  }
  expect(refusalOfError(new RangeError("a defect"))).toBeUndefined();
});
