/** Classify the source-backed visual elements found in one article. */
import type { VisualElementTable } from "./declare-visual-elements";
import {
  extractDigestVisualElements,
  SpanDriftError,
  type DigestVisualElementInput,
} from "./extract-digest-visual-elements";

export type DigestVisualElementClass = "chartable" | "narrative" | "unclassified";
export type DigestVisualExtractionSettings = {
  max_per_article: number;
  min_chart_points: number;
};
export type DigestVisualExtractionHealth = {
  span_integrity: boolean;
  elements_found: number | null;
  element_class: DigestVisualElementClass | null;
};

function classifyElements(table: VisualElementTable, minChartPoints: number): DigestVisualElementClass {
  const valuesByUnit = new Map<string, Set<string>>();
  for (const element of table.elements) {
    if (element.kind !== "quantity" || element.value === null) continue;
    const unit = element.unit ?? "";
    const values = valuesByUnit.get(unit) ?? new Set<string>();
    values.add(element.value);
    valuesByUnit.set(unit, values);
  }
  if (valuesByUnit.size === 0) return "narrative";
  const widest = Math.max(...[...valuesByUnit.values()].map(values => values.size));
  return widest >= minChartPoints ? "chartable" : "unclassified";
}

export function measureDigestVisualExtractionHealth(
  input: Omit<DigestVisualElementInput, "mentions" | "label_kinds">
    & DigestVisualExtractionSettings,
): DigestVisualExtractionHealth | null {
  if (input.text.length === 0) return null;
  if (!Number.isSafeInteger(input.min_chart_points) || input.min_chart_points < 1) {
    throw new Error("Digest visual minimum chart points must be a positive integer");
  }
  let table: VisualElementTable;
  try {
    table = extractDigestVisualElements({
      ...input,
      mentions: [],
      label_kinds: {},
    });
  } catch (error) {
    if (error instanceof SpanDriftError) {
      return { span_integrity: false, elements_found: null, element_class: null };
    }
    throw error;
  }
  return {
    span_integrity: true,
    elements_found: table.elements.length,
    element_class: classifyElements(table, input.min_chart_points),
  };
}
