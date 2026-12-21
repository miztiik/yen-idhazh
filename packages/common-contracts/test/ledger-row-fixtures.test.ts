/** Do the recorded Python examples of the Python-owned ledger rows read through their TypeScript copies unchanged? */
import { expect, test } from "bun:test";
import { z } from "zod";
import * as exported from "../src/index";

type RowContract = { schemaVersion: string; schema: z.ZodType };

// Named examples the Python tests record under tests/fixtures/contracts/<stem>/, several under an older stamp.
const FIXTURES: Readonly<Record<string, readonly [contract: string, names: readonly string[]]>> = {
  "seen-row": ["SeenRowContract", ["first-sight.json"]],
  "feed-retirement-row": ["FeedRetirementRowContract", ["answered-and-never-read.json", "gone.json"]],
  "item-health-summary-row": ["ItemHealthSummaryRowContract", ["nothing-was-timed.json", "published-day.json"]],
  "visual-prune-row": ["VisualPruneRowContract", ["fuse-tripped.json", "policy-off.json"]],
  "counterfactual-score-row": [
    "CounterfactualScoreRowContract",
    ["a-refused-candidate-a-heavier-lens-would-lift.json", "no-lens-matched-so-both-scores-agree.json"],
  ],
  "pages-publication-row": ["PagesPublicationRowContract", ["deployed.json"]],
  "live-telemetry-run-row": ["LiveTelemetryRunRowContract", ["pushed.json"]],
  "published-row": ["StrictPublishedRowContract", ["one-item.json"]],
};

for (const [stem, [contractName, names]] of Object.entries(FIXTURES)) {
  test(`${stem} examples parse through ${contractName} with every cell and their own stamp kept`, async () => {
    const { schema } = (exported as Record<string, unknown>)[contractName] as RowContract;
    for (const name of names) {
      const raw = await Bun.file(new URL(`../../../tests/fixtures/contracts/${stem}/${name}`, import.meta.url)).json();
      expect(schema.parse(raw)).toEqual(raw);
    }
  });
}
