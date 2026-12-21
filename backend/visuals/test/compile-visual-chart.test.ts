/** Do chart forms preserve the recorded marks, source chains and refusals? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { VisualDataSchema, VISUAL_DATA_VERSION } from "@idhazh/common-contracts/schemas/visual-data";
import { serializeVisualData } from "@idhazh/common-contracts/serialize-visual-data";
import { compileVisualChart } from "../src/compile-visual-chart";
import { VisualElementTableSchema } from "../src/declare-visual-elements";
import { VisualsConfigSchema } from "../src/declare-visual-config";
import { VISUAL_ROLES, VisualPlanSchema } from "../src/declare-visual-plan";
import { PLAN_VOCABULARY_VERSION } from "../src/declare-visual-vocabulary";

function fixture(path: string): unknown {
  return JSON.parse(readFileSync(new URL(`../../../tests/fixtures/${path}`, import.meta.url), "utf8"));
}
const config = JSON.parse(readFileSync(new URL("../../../config/idhazh.json", import.meta.url), "utf8"));
const visuals = VisualsConfigSchema.parse(config.visuals);

function plan(name: string) {
  const raw = fixture(`visual-validator/plans/${name}.json`) as Record<string, unknown>;
  return VisualPlanSchema.parse({ ...raw, plan_version: PLAN_VOCABULARY_VERSION });
}
function table(name: string) {
  return VisualElementTableSchema.parse(fixture(`visual-validator/tables/${name}.json`));
}
function expectChart(
  planName: string, tableName: string, resultName: string,
  change: Record<string, unknown> = {},
) {
  const input = VisualPlanSchema.parse({ ...plan(planName), ...change });
  const result = compileVisualChart(input, table(tableName), visuals);
  const expected = VisualDataSchema.parse(fixture(`contracts/visual-data/${resultName}.json`));
  expect(serializeVisualData(result.data)).toBe(serializeVisualData({ ...expected, version: VISUAL_DATA_VERSION }));
  expect(result.evidence.displayed_values).toBeGreaterThan(0);
  expect(result.alt_text).not.toBe("");
  return result;
}

describe("source-backed chart compilation", () => {
  test("compiles the wind bars and retained dot, line, scatter and bubble forms", () => {
    const bar = compileVisualChart(plan("passes"), table("wind"), visuals);
    expect(bar.alt_text).toStartWith("Bar chart.");
    expect(bar.data.encoding.quantity).toHaveLength(4);
    expectChart("passes", "wind", "dot-from-wind", {
      type: "dot", caption: "Dots place each country's figure on one shared scale.",
    });
    expectChart("line-trend", "line-trend", "line-from-wind");
    expectChart("scatter-relationship", "scatter-relationship", "scatter-relationship");
    expectChart("bubble-relationship", "scatter-relationship", "bubble-relationship");
  });

  test("retains declared wholes for stacked and pie charts", () => {
    const stacked = expectChart("stacked-valid", "stacked-whole", "stacked-bar-from-whole");
    expect(stacked.alt_text).toBe("Stacked bar chart. 0.03 GW: Wind 10 MW; solar 10 MW; hydro 10 MW.");
    const pie = expectChart("pie-valid", "pie-whole", "pie-from-declared-whole");
    expect(pie.alt_text).toContain("Declared total: 76 MW.");
  });

  test("pairs slope measurements with their source dates and entities", () => {
    const quantities = ["quantity-12-19", "quantity-32-39", "quantity-61-68", "quantity-81-88"];
    const times = ["date-23-27", "date-43-47"];
    const entities = ["entity-0-7", "entity-49-56"];
    const encodings = Object.fromEntries(VISUAL_ROLES.map(role => [
      role, role === "quantity" ? quantities : role === "time" ? times : role === "entity" ? entities : [],
    ]));
    const slope = expectChart("passes", "wind-slope", "slope-from-wind", {
      purpose: "change", type: "slope",
      caption: "Each line joins a country's figures across two years.",
      element_ids: [...times, ...entities, ...quantities],
      labels: [...times, ...entities], annotations: [quantities[1]], encodings,
    });
    expect(slope.alt_text).toStartWith("Slope chart.");
  });

  test("builds histogram bins from the original cited measurements", () => {
    const base = plan("passes");
    const bins = base.encodings.quantity;
    const encodings = Object.fromEntries(VISUAL_ROLES.map(role => [role, role === "bins" ? bins : []]));
    const histogram = VisualPlanSchema.parse({
      ...base, type: "histogram", encodings, element_ids: bins, labels: [], annotations: [bins.at(-1)],
    });
    const source = table("wind");
    const elements = source.elements.map(element => element.element_id === "quantity-112-120"
      ? { ...element, span_excerpt: "2,100 kW", unit: "kw" } : element);
    const result = compileVisualChart(histogram, VisualElementTableSchema.parse({ ...source, elements }), visuals);
    const expected = VisualDataSchema.parse(fixture("contracts/visual-data/histogram-from-wind.json"));
    expect(serializeVisualData(result.data)).toBe(serializeVisualData({ ...expected, version: VISUAL_DATA_VERSION }));
    expect(result.data.histogram_unit).toBe("kw");
    expect(result.alt_text).toStartWith("Histogram chart.");
  });

  test("refuses a plan with a missing cited source instead of emitting a chart", () => {
    expect(() => compileVisualChart(plan("element-missing"), table("wind"), visuals)).toThrow("element_exists");
  });
});
