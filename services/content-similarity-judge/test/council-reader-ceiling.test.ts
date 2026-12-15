/** The council reader must open the version that this judge's own writers stamp on its ledger files. */
import { expect, test } from "bun:test";
import { resolveCouncilLedger } from "../../../packages/ledger-file-writer/src/council-ledger-registration";
import { SimilarityPairRowContract } from "../src/declare-similarity-pair-row";
import { SimilarityThresholdRowContract } from "../src/declare-similarity-threshold-row";

test("the council reader opens the version the similarity writers stamp", () => {
  const written = { "pair-verdicts": SimilarityPairRowContract, "threshold-history": SimilarityThresholdRowContract };
  for (const [ledger, { schemaVersion }] of Object.entries(written)) {
    // Versions are YYYY-MM-DD, so their string order is their date order.
    expect([ledger, resolveCouncilLedger(ledger).version >= schemaVersion]).toEqual([ledger, true]);
  }
});
