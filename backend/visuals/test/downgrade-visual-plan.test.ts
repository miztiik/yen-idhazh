/** Do chart replacements keep their source evidence and configured floor? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { VisualElementTableSchema } from "../src/declare-visual-elements";
import { VisualsConfigSchema } from "../src/declare-visual-config";
import { VisualPlanSchema } from "../src/declare-visual-plan";
import { PLAN_VOCABULARY_VERSION } from "../src/declare-visual-vocabulary";
import { downgradeVisualPlan, visualDepthFloor } from "../src/downgrade-visual-plan";
import { compileVisualChart } from "../src/compile-visual-chart";
import type { VisualPlanRejection } from "../src/validate-visual-plan";

function fixture(path: string): unknown {
  return JSON.parse(readFileSync(new URL(`../../../tests/fixtures/visual-validator/${path}.json`, import.meta.url), "utf8"));
}
const visuals = VisualsConfigSchema.parse({ downgrade_enabled: true });
const wind = VisualElementTableSchema.parse(fixture("tables/wind"));
const comparison = VisualPlanSchema.parse({
  ...fixture("plans/passes") as object,
  type: "comparison", plan_version: PLAN_VOCABULARY_VERSION,
});

describe("chart downgrade", () => {
  test("keeps all selected elements and evidence when a replacement clears its floor", () => {
    const result = downgradeVisualPlan(comparison, wind, visuals, { bar: [3, 4, 5, 8] });
    expect(result).not.toBeNull();
    expect(result!.edge).toEqual(["comparison", "bar"]);
    expect(result!.floor).toBe(4);
    expect(result!.plan.element_ids).toEqual(comparison.element_ids);
    expect(result!.plan.annotations).toEqual(comparison.annotations);
    expect(compileVisualChart(result!.plan, wind, visuals).data.type).toBe("bar");
  });

  test("requires a real floor and records an eligible candidate that misses it", () => {
    expect(visualDepthFloor([], 50)).toBeNull();
    expect(downgradeVisualPlan(comparison, wind, visuals, {})).toBeNull();
    const evidence = { deepest_depth: 0, gate_floor_applied: null as boolean | null };
    expect(downgradeVisualPlan(comparison, wind, visuals, { bar: [5, 6, 7, 8] }, { evidence })).toBeNull();
    expect(evidence).toEqual({ deepest_depth: 1, gate_floor_applied: true });
    const unannotated = VisualPlanSchema.parse({ ...comparison, annotations: [] });
    expect(downgradeVisualPlan(unannotated, wind, visuals, { bar: [3, 4, 5, 8] })).toBeNull();
  });

  test("does not bypass a failed whole when switching pie to stacked bar", () => {
    const raw = fixture("plans/pie-not-exhaustive") as Record<string, unknown>;
    const pie = VisualPlanSchema.parse({ ...raw, plan_version: PLAN_VOCABULARY_VERSION });
    const table = VisualElementTableSchema.parse(fixture("tables/pie-whole"));
    const rejected: VisualPlanRejection[] = [];
    expect(downgradeVisualPlan(pie, table, visuals, { stacked_bar: [3, 4, 5, 8] }, { rejected })).toBeNull();
    expect(rejected.some(reason => reason.check === "stacked_bar_exhaustive")).toBe(true);
  });
});
