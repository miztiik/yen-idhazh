/** Do native visual-decision reads retain the chart-or-none and outcome rules? */
import { expect, test } from "bun:test";
import {
  VISUAL_DECISION_VERSION, VisualDecisionSchema,
} from "../src/schemas/visual-decision.schema";

async function fixture(name: string): Promise<Record<string, unknown>> {
  return Bun.file(new URL(`../../../tests/fixtures/contracts/visual-decision/${name}`, import.meta.url)).json();
}

test("named retained visual decisions parse without changing their recorded states", async () => {
  for (const name of [
    "none.json", "none-the-gate-refused.json",
    "chart-rendered.json", "chart-render-failed.json",
  ]) {
    const raw = await fixture(name);
    const parsed = VisualDecisionSchema.parse(raw);
    expect(parsed.version).toBe(raw.version as string);
    expect(parsed.kind).toBe(raw.kind as "chart" | "none" | "whowhat");
    expect(parsed.visual_state).toBe(raw.visual_state as "absent" | "rendered" | "render_failed");
    expect(VisualDecisionSchema.parse(parsed)).toEqual(parsed);
  }
});

test("visual decisions preserve the old chart default and discard the retired grid", async () => {
  const raw = await fixture("chart-rendered.json");
  const { drafted_chart: _drafted, ...withoutDraftedFlag } = raw;
  void _drafted;
  expect(VisualDecisionSchema.parse(withoutDraftedFlag).drafted_chart).toBe(true);

  const historicalGrid = VisualDecisionSchema.parse({
    ...(await fixture("none.json")),
    kind: "whowhat",
    whowhat_grid: { title: "retired payload" },
  });
  expect(historicalGrid.kind).toBe("whowhat");
  expect(historicalGrid).not.toHaveProperty("whowhat_grid");
});

test("visual decisions enforce delivery evidence, visual state and chart evidence", async () => {
  const none = await fixture("none.json");
  expect(VisualDecisionSchema.safeParse({ ...none, spec: "unexpected chart" }).success).toBe(false);
  expect(VisualDecisionSchema.safeParse({
    ...none,
    planned_type: "bar",
    downgrade_depth: null,
  }).success).toBe(false);

  const chart = await fixture("chart-rendered.json");
  expect(VisualDecisionSchema.safeParse({ ...chart, data_path: null }).success).toBe(false);
  expect(VisualDecisionSchema.safeParse({
    ...chart,
    chart_evidence: {
      displayed_values: 1,
      derived_values: 2,
      trusted_values: 1,
      derived_value_rate: 2,
      trusted_data_ratio: 1,
    },
  }).success).toBe(false);
});

test("visual decision declares the current native schema version", () => {
  const metadata = VisualDecisionSchema.meta() as {
    version: string; changelog: { version: string; change: string; why: string }[];
  };
  expect(metadata.version).toBe(VISUAL_DECISION_VERSION);
  expect(metadata.changelog[0]!.version).toBe(metadata.version);
  expect(metadata.changelog.every(entry => entry.change && entry.why)).toBe(true);
});
