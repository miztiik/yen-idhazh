/** How do resolved, source-backed values become the marks a browser draws? */
import { sanitizeText } from "@idhazh/common-contracts/source-text";
import {
  VISUAL_DATA_VERSION, VISUAL_RENDERER_VERSION, VisualDataSchema,
} from "@idhazh/common-contracts/schemas/visual-data";
import type { VisualData } from "@idhazh/common-contracts/schemas/visual-data";
import type { VisualElementTable } from "./declare-visual-elements";
import { VISUAL_ROLES } from "./declare-visual-plan";
import type { VisualPlan, VisualRole } from "./declare-visual-plan";
import { visualFigure } from "./compile-visual-alt-text";
import type { VisualFigure } from "./compile-visual-alt-text";
import {
  VisualCompileError, refuseVisualLabelCollisions, visualMarkText, visualTimeValue,
} from "./compile-visual-labels";
import type { VisualLabels } from "./compile-visual-labels";
import { emphasizedVisualMark } from "./compile-visual-observations";
import type { VisualChannels } from "./compile-visual-observations";

const VALUE_ROLES = new Set<VisualRole>(["quantity", "quantity_x", "size", "bins"]);

export function compileVisualData(input: {
  plan: VisualPlan;
  table: VisualElementTable;
  type: string;
  channels: VisualChannels;
  labels: VisualLabels;
  maxLabelCharacters: number | null;
  histogramUnit: string | null;
  histogramUnitTableVersion: string | null;
}): { data: VisualData; figures: VisualFigure[] } {
  const { plan, table, type, channels, labels, maxLabelCharacters } = input;
  refuseVisualLabelCollisions(channels, VALUE_ROLES, labels, maxLabelCharacters);
  const marks: Record<string, unknown>[] = [];
  const figures = new Map<string, VisualFigure>();
  const encoded = Object.fromEntries(VISUAL_ROLES.map(role => [role, [] as string[]])) as Record<VisualRole, string[]>;
  const markByValue = new Map<string, string>();
  for (const role of VISUAL_ROLES) {
    for (const [index, value] of channels[role].entries()) {
      const markId = `m${marks.length}`;
      markByValue.set(`${role}:${index}`, markId);
      if (VALUE_ROLES.has(role)) {
        const figure = visualFigure(value, labels.elements);
        if (role === "quantity" || (type === "histogram" && role === "bins")) figures.set(markId, figure);
        const sourceText = value.derived === null
          ? null
          : sanitizeText(value.derived.inputs.map(id => {
            const element = labels.elements.get(id);
            if (!element) throw new VisualCompileError("a derived value names an absent element");
            return element.span_excerpt;
          }).join("; "));
        marks.push({
          mark_id: markId, text: null, time: null, value: figure.stated, unit: figure.unit,
          source_text: sourceText, element_id: value.element_id, derived: value.derived,
        });
      } else {
        const text = visualMarkText(value, labels, maxLabelCharacters);
        if (!text) throw new VisualCompileError(`a ${role} mark has no text and cannot be drawn`);
        marks.push({
          mark_id: markId, text, time: role === "time" ? visualTimeValue(value, labels) : null,
          value: null, unit: null, source_text: null,
          element_id: value.element_id, derived: value.derived,
          ...(value.model_text != null ? { label_source: "model" } : {}),
        });
      }
      encoded[role].push(markId);
    }
  }
  const wholeId = type === "pie" || type === "stacked_bar" ? plan.declared_whole_element_id : null;
  const wholeElement = type === "pie" && wholeId !== null ? labels.elements.get(wholeId) : undefined;
  if (type === "pie" && wholeId !== null && !wholeElement) {
    throw new VisualCompileError("a declared whole does not identify a source element");
  }
  const data = VisualDataSchema.parse({
    version: VISUAL_DATA_VERSION,
    item_id: table.item_id,
    type,
    renderer_version: VISUAL_RENDERER_VERSION,
    histogram_unit: input.histogramUnit,
    histogram_unit_table_version: input.histogramUnitTableVersion,
    declared_whole_element_id: wholeId,
    declared_whole: wholeElement
      ? { element_id: wholeElement.element_id, text: sanitizeText(wholeElement.span_excerpt).trim() }
      : null,
    title: plan.title === null ? null : sanitizeText(plan.title).trim() || null,
    caption: plan.caption === null ? null : sanitizeText(plan.caption).trim() || null,
    ...(plan.presentation?.axis_titles ? { axis_titles: plan.presentation.axis_titles } : {}),
    emphasized_mark_id: emphasizedVisualMark(plan, type, channels, markByValue),
    marks,
    encoding: encoded,
  });
  const figureIds = encoded[type === "histogram" ? "bins" : "quantity"];
  return {
    data,
    figures: figureIds.map(id => {
      const figure = figures.get(id);
      if (!figure) throw new VisualCompileError("a measured mark has no source figure");
      return figure;
    }),
  };
}
