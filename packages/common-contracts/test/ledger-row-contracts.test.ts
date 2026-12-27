/** Do the TypeScript copies of the Python-owned ledger rows keep the model's stamp, field order and rules? */
import { expect, test } from "bun:test";
import { z } from "zod";
import * as exported from "../src/index";
import { LEDGER_ROW_CASES } from "./ledger-row-cases";

type RowContract = { schemaVersion: string; schema: z.ZodType };

// Each stamp is copied from the Pydantic model's newest changelog entry.
const STAMPS: Readonly<Record<string, string>> = {
  SeenRowContract: "2026-08-31",
  FeedRetirementRowContract: "2026-09-17",
  VisualPruneRowContract: "2026-12-24",
  CounterfactualScoreRowContract: "2026-09-14T11:00",
  PagesPublicationRowContract: "2026-11-29",
  LiveTelemetryRunRowContract: "2026-11-29",
  StrictPublishedRowContract: "2026-09-12T18:40",
  TopicQualityRowContract: "2026-12-26",
  TopicMetricsRowContract: "2026-12-27",
  TopicTreeCasesRowContract: "2026-12-27",
  TopicTreeVerdictsRowContract: "2026-12-27",
  TreeSettingTrialsRowContract: "2026-12-27",
};

function contractNamed(name: string): RowContract {
  const found = (exported as Record<string, unknown>)[name];
  expect(found).toBeDefined();
  return found as RowContract;
}

test("every named contract has a stamp and a case table", () => {
  expect(Object.keys(LEDGER_ROW_CASES).sort()).toEqual(Object.keys(STAMPS).sort());
});

for (const [name, table] of Object.entries(LEDGER_ROW_CASES)) {
  test(`${name} accepts and refuses exactly the rows the Python model does`, () => {
    const { schema } = contractNamed(name);
    for (const { name: caseName, row, accepted } of table.cases) {
      expect({ caseName, accepted: schema.safeParse(row).success }).toEqual({ caseName, accepted });
    }
    expect(table.cases.some(({ accepted }) => accepted)).toBe(true);
    expect(table.cases.some(({ accepted }) => !accepted)).toBe(true);
  });

  test(`${name} carries the model's stamp and its one-line changelog`, () => {
    const { schema, schemaVersion } = contractNamed(name);
    const meta = schema.meta() as { version: string; changelog: { version: string; change: string }[] };
    expect(schemaVersion).toBe(STAMPS[name]!);
    expect(meta.version).toBe(schemaVersion);
    expect(meta.changelog[0]?.version).toBe(schemaVersion);
    expect(meta.changelog.length).toBeLessThanOrEqual(5);
    expect(meta.changelog.map(({ version }) => version)).toEqual(
      meta.changelog.map(({ version }) => version).sort().reverse(),
    );
    for (const entry of meta.changelog) expect(Object.keys(entry).sort()).toEqual(["change", "version", "why"]);
    const firstAccepted = table.cases.find(({ accepted }) => accepted)!.row;
    const { version: _stamp, ...unstamped } = firstAccepted;
    expect(schema.parse(unstamped)).toMatchObject({ version: schemaVersion });
  });

  test(`${name} lists its columns in the Python model's field order and refuses unknown keys`, () => {
    const described = z.toJSONSchema(contractNamed(name).schema) as {
      properties: Record<string, unknown>; additionalProperties?: unknown;
    };
    expect(Object.keys(described.properties)).toEqual([...table.pythonFieldOrder]);
    expect(described.additionalProperties).toBe(false);
  });
}
