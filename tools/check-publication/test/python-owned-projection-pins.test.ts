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

// Python lists a flat string column as Arrow's default list, whose items may be null; z.array(z.string())
// derives a list of non-null items. The projection keeps Python's spelling until the writer can spell it too.
const FLAT_STRING_LIST_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  "feed-retirements": ["evidence_dates", "evidence_run_ids"],
};

test("every projection is pinned to a copy or named as not yet copied", () => {
  expect([...Object.keys(COPIES), ...NOT_YET_COPIED].sort()).toEqual(Object.keys(PythonOwnedLedgerProjections).sort());
});

for (const [ledger, contract] of Object.entries(COPIES)) {
  test(`${ledger}: the copy derives the projection's stamp, column order and types`, () => {
    const projection = PythonOwnedLedgerProjections[ledger]!;
    const projected = fieldsToLogical(projection.fields);
    const derived = appendIdentityColumns(describeObjectSchema(contract.schema).fields);
    expect(projection.schemaVersion).toBe(contract.schemaVersion);
    expect(derived.map(({ name }) => name)).toEqual(projected.map(({ name }) => name));
    const differing = projected.filter(column =>
      !Bun.deepEquals(derived.find(({ name }) => name === column.name), column));
    expect(differing.map(({ name }) => name).sort()).toEqual([...(FLAT_STRING_LIST_COLUMNS[ledger] ?? [])]);
    for (const column of differing) {
      expect(column.type).toMatchObject({ kind: "list", itemNullable: true });
      expect(derived.find(({ name }) => name === column.name)?.type).toMatchObject({ kind: "list", itemNullable: false });
    }
  });
}
