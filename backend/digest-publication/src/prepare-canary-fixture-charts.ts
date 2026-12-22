/** Which named charts does the independent browser fixture put on its populated day? */
import { DigestDaySchema, type DigestDay } from "@idhazh/common-contracts/schemas/digest-day";
import { VISUAL_RENDERER_VERSION } from "@idhazh/common-contracts/schemas/visual-data";
import {
  compileVisualChart, PLAN_VOCABULARY_VERSION, serializeVisualData, VisualElementTableSchema,
  VisualPlanSchema, VisualsConfigSchema,
} from "@idhazh/visuals";
import { expectedDigestChartPath } from "./digest-chart-path";

const chartInputs = new Map<number, readonly [string, string]>([
  [0, ["passes", "wind"]],
  [4, ["stacked-valid", "stacked-whole"]],
  [6, ["line-trend", "line-trend"]],
  [7, ["bubble-relationship", "scatter-relationship"]],
]);
// This chart has no unit to read from the source elements.
const secondChartMarks = [["Filed", "320"], ["Reviewed", "210"], ["Approved", "95"]] as const;

async function namedFixture(kind: "plans" | "tables", name: string): Promise<object> {
  return Bun.file(new URL(`../../../tests/fixtures/visual-validator/${kind}/${name}.json`, import.meta.url)).json();
}

function unitlessBars(itemId: string) {
  const marks = [
    ...secondChartMarks.map(([text], index) => ({
      mark_id: `m${index}`, element_id: `canary-1-${index}`, text, value: null,
    })),
    ...secondChartMarks.map(([, value], index) => ({
      mark_id: `m${secondChartMarks.length + index}`, element_id: `canary-2-${index}`, text: null, value,
    })),
  ];
  return {
    item_id: itemId, type: "bar", renderer_version: VISUAL_RENDERER_VERSION,
    declared_whole_element_id: null, declared_whole: null,
    title: null, caption: null, emphasized_mark_id: marks[secondChartMarks.length]!.mark_id,
    marks: marks.map(mark => ({ ...mark, source_text: null, unit: null, derived: null })),
    encoding: {
      category: marks.slice(0, secondChartMarks.length).map(mark => mark.mark_id),
      quantity: marks.slice(secondChartMarks.length).map(mark => mark.mark_id),
      quantity_x: [], time: [], series: [], size: [], bins: [], entity: [], event_label: [],
    },
  };
}

export async function prepareCanaryFixtureCharts(day: DigestDay, settings: unknown) {
  const visuals = VisualsConfigSchema.parse(settings);
  const charts: { path: string; json: string }[] = [];
  const items = await Promise.all(day.items.map(async (item, index) => {
    if (index === 2) return {
      ...item, visual: {
        kind: "chart", state: "render_failed", data_path: null,
        alt: "Bar chart. Coal 41 percent; Gas 22 percent; Wind 19 percent.",
      },
    };
    const inputs = chartInputs.get(index);
    if (index !== 3 && inputs === undefined) return item;
    let data: unknown;
    let alt: string;
    if (inputs === undefined) {
      data = unitlessBars(item.item_id);
      alt = "Bar chart. Filed 320; Reviewed 210; Approved 95.";
    } else {
      const [rawPlan, rawTable] = await Promise.all([
        namedFixture("plans", inputs[0]), namedFixture("tables", inputs[1]),
      ]);
      const plan = VisualPlanSchema.parse({ ...rawPlan, plan_version: PLAN_VOCABULARY_VERSION });
      const table = VisualElementTableSchema.parse({ ...rawTable, item_id: item.item_id });
      const compiled = compileVisualChart(plan, table, visuals);
      data = compiled.data;
      alt = compiled.alt_text;
    }
    const path = expectedDigestChartPath(day.date, item.item_id);
    charts.push({ path, json: serializeVisualData(data) });
    return { ...item, visual: { kind: "chart", state: "rendered", data_path: path, alt } };
  }));
  return { day: DigestDaySchema.parse({ ...day, items }), charts };
}
