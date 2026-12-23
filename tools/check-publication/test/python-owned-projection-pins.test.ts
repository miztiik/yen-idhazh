/** Does every Python-owned column projection list the columns the TypeScript copy of its row derives? */
import { expect, test } from "bun:test";
import {
  CounterfactualScoreRowContract, EvalRowContract, FeedHealthRowContract, FeedRetirementRowContract,
  ItemHealthRowContract, ItemHealthSummaryRowContract, LiveTelemetryRunRowContract,
  PagesPublicationRowContract, SeenRowContract, StrictPublishedRowContract, VisualAttemptRowContract,
  VisualPruneRowContract,
} from "@idhazh/common-contracts";
import { appendIdentityColumns, describeObjectSchema } from "@idhazh/ledger-file-writer";
import { fieldsToLogical } from "../src/published-ledger-contracts";
import { PythonOwnedLedgerProjections } from "../src/python-owned-ledger-projections";

// One entry per projection whose TypeScript copy is in common-contracts. A projection joins when its copy lands.
const COPIES = {
  seen: SeenRowContract,
  "feed-health": FeedHealthRowContract,
  "item-health": ItemHealthRowContract,
  "summary-quality-evals": EvalRowContract,
  "item-health-summary": ItemHealthSummaryRowContract,
  published: StrictPublishedRowContract,
  "feed-retirements": FeedRetirementRowContract,
  "visual-prunes": VisualPruneRowContract,
  "visual-design-attempts": VisualAttemptRowContract,
  "counterfactual-scores": CounterfactualScoreRowContract,
  "pages-publications": PagesPublicationRowContract,
  "live-telemetry-runs": LiveTelemetryRunRowContract,
} as const;
const NOT_YET_COPIED = ["gardener", "harvest-corpus-runs", "run-shards", "selected-top-stories", "selection-runs"];

test("every projection is pinned to a copy or named as not yet copied", () => {
  expect([...Object.keys(COPIES), ...NOT_YET_COPIED].sort()).toEqual(Object.keys(PythonOwnedLedgerProjections).sort());
});

for (const [ledger, contract] of Object.entries(COPIES)) {
  test(`${ledger}: the copy derives the projection's stamp, column order and types`, () => {
    const projection = PythonOwnedLedgerProjections[ledger]!;
    expect(projection.schemaVersion).toBe(contract.schemaVersion);
    expect(appendIdentityColumns(describeObjectSchema(contract.schema).fields)).toEqual(fieldsToLogical(projection.fields));
  });
}
