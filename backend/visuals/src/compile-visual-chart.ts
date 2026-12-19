/** How does an accepted source-backed plan become one complete chart? */
import type { VisualData } from "@idhazh/common-contracts/schemas/visual-data";
import type { ChartEvidence } from "@idhazh/common-contracts/schemas/visual-decision";
import type { DisplayedValue } from "./declare-derived-value";
import { VisualElementTableSchema } from "./declare-visual-elements";
import type { VisualElementTable } from "./declare-visual-elements";
import { VisualsConfigSchema } from "./declare-visual-config";
import type { VisualsConfig } from "./declare-visual-config";
import { VISUAL_ROLES, VisualPlanSchema } from "./declare-visual-plan";
import type { VisualPlan, VisualRole } from "./declare-visual-plan";
import { TYPE_RULES, VALUE_ROLES } from "./declare-visual-vocabulary";
import { validateVisualPlan } from "./validate-visual-plan";
import { histogramUnitAndVersion, resolveDisplayedValues } from "./resolve-visual-values";
import { measureDisplayedValues } from "./measure-visual-evidence";
import { visualAltText } from "./compile-visual-alt-text";
import { canCompileVisual } from "./compile-visual-capabilities";
import { compileVisualData } from "./compile-visual-data";
import { VisualCompileError } from "./compile-visual-labels";
import { checkVisualChannels } from "./compile-visual-observations";

export interface CompiledVisualChart {
  alt_text: string;
  data: VisualData;
  evidence: ChartEvidence;
}

export function compileVisualChart(
  inputPlan: VisualPlan,
  inputTable: VisualElementTable,
  inputVisuals: VisualsConfig,
): CompiledVisualChart {
  const plan = VisualPlanSchema.parse(inputPlan);
  const table = VisualElementTableSchema.parse(inputTable);
  const visuals = VisualsConfigSchema.parse(inputVisuals);
  if (plan.decision !== "visual") {
    throw new VisualCompileError("this plan asks for no picture, so there is nothing to compile");
  }
  const type = plan.type;
  if (!canCompileVisual(type)) {
    throw new VisualCompileError(`this build cannot draw the plan's ${type ?? "no type"} type`);
  }
  const rejections = validateVisualPlan(plan, table, visuals);
  if (rejections.length) {
    throw new VisualCompileError(`${type} was refused on ${rejections.map(rejection => rejection.check).join(", ")}`);
  }
  const resolved = resolveDisplayedValues(plan, table, visuals);
  if (resolved.refusal !== null) {
    throw new VisualCompileError(`${resolved.refusal.check}: ${resolved.refusal.detail}`);
  }
  const rules = TYPE_RULES.get(type);
  if (rules === undefined) throw new VisualCompileError(`no role rules exist for ${type}`);
  const allowed = new Set([...rules.required, ...rules.optional]);
  const channels = Object.fromEntries(VISUAL_ROLES.map(role => [
    role, allowed.has(role) ? resolved.values.filter(value => value.role === role) : [],
  ])) as Record<VisualRole, DisplayedValue[]>;
  if (plan.presentation !== null) {
    for (const role of ["category", "entity", "series"] as const) {
      if (plan.presentation[role].length > 0) {
        channels[role] = plan.presentation[role].map(model_text => ({
          role, element_id: null, derived: null, model_text,
        }));
      }
    }
  }
  const known = new Map(table.elements.map(element => [element.element_id, element]));
  const labels = { elements: known, display: plan.display_labels };
  const maxLabelCharacters = type === "stacked_bar" ? null : visuals.max_label_characters;
  checkVisualChannels(type, channels, labels, maxLabelCharacters);
  let histogramUnit: string | null = null;
  let histogramUnitTableVersion: string | null = null;
  if (type === "histogram") {
    const sources = plan.encodings.bins.map(id => {
      const source = known.get(id);
      if (source === undefined) throw new VisualCompileError("a histogram names an absent source value");
      return source;
    });
    [histogramUnit, histogramUnitTableVersion] = histogramUnitAndVersion(sources);
  }
  const { data, figures } = compileVisualData({
    plan, table, type, channels, labels, maxLabelCharacters, histogramUnit, histogramUnitTableVersion,
  });
  return {
    alt_text: visualAltText({
      type, channels, figures, labels, maxLabelCharacters,
      declaredWhole: data.declared_whole, histogramUnit,
    }),
    data,
    evidence: measureDisplayedValues(VALUE_ROLES.flatMap(role => channels[role]), table),
  };
}
