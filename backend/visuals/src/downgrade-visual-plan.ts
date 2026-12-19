/** When can a refused plan retain its evidence in a weaker chart form? */
import { canCompileVisual, COMPILED_VISUAL_TYPES } from "./compile-visual-capabilities";
import type { VisualElementTable } from "./declare-visual-elements";
import type { VisualsConfig } from "./declare-visual-config";
import { VISUAL_ROLES, VisualPlanSchema } from "./declare-visual-plan";
import type { VisualPlan, VisualRole, VisualType } from "./declare-visual-plan";
import { DOWNGRADE_EDGES, TYPE_RULES } from "./declare-visual-vocabulary";
import type { VisualDowngradeEdge } from "./declare-visual-vocabulary";
import { validateVisualPlan } from "./validate-visual-plan";
import type { VisualPlanRejection } from "./validate-visual-plan";

export interface VisualDowngrade {
  plan: VisualPlan;
  depth: number;
  edge: readonly [VisualType, VisualType];
  floor: number;
}

export interface VisualDowngradeEvidence {
  deepest_depth: number;
  gate_floor_applied: boolean | null;
}

export function visualDepthFloor(published: readonly number[], percentile: number): number | null {
  if (published.length === 0) return null;
  const ordered = [...published].sort((a, b) => a - b);
  return ordered[Math.max(1, Math.ceil(percentile / 100 * ordered.length)) - 1]!;
}

function restyleVisualPlan(plan: VisualPlan, target: VisualType): VisualPlan {
  const rule = TYPE_RULES.get(target);
  if (rule === undefined) throw new Error(`no role rules exist for ${target}`);
  const allowed = new Set([...rule.required, ...rule.optional]);
  const encodings = Object.fromEntries(VISUAL_ROLES.map(role => [
    role, allowed.has(role) ? plan.encodings[role] : [],
  ])) as Record<VisualRole, string[]>;
  if (plan.type === "pie" && target === "stacked_bar") {
    encodings.category = plan.declared_whole_element_id === null ? [] : [plan.declared_whole_element_id];
    encodings.series = [...plan.encodings.category];
  }
  return VisualPlanSchema.parse({ ...plan, type: target, encodings });
}

export function downgradeVisualPlan(
  plan: VisualPlan,
  table: VisualElementTable,
  visuals: VisualsConfig,
  publishedMarks: Readonly<Partial<Record<VisualType, readonly number[]>>>,
  options: {
    edges?: ReadonlyMap<VisualType, readonly VisualDowngradeEdge[]>;
    rejected?: VisualPlanRejection[];
    evidence?: VisualDowngradeEvidence;
  } = {},
): VisualDowngrade | null {
  const selected: readonly VisualType[] = visuals.type_selection_enabled
    ? visuals.enabled_types.filter(canCompileVisual)
    : COMPILED_VISUAL_TYPES;
  if (!visuals.downgrade_enabled || !visuals.enabled_kinds.includes("chart")
    || plan.decision !== "visual" || plan.type === null
    || (visuals.type_selection_enabled && !selected.includes(plan.type))) return null;
  const pieWholeRejected = plan.type === "pie"
    && validateVisualPlan(plan, table, visuals).some(rejection => rejection.check === "pie_exhaustive");
  let frontier: VisualType[] = [plan.type];
  const walked = new Set(frontier);
  const edges = options.edges ?? DOWNGRADE_EDGES;
  for (const [index, percentile] of visuals.downgrade_floor_percentiles.entries()) {
    const depth = index + 1;
    const onward: VisualType[] = [];
    for (const source of frontier) {
      for (const edge of edges.get(source) ?? []) {
        if (walked.has(edge.target) || plan.purpose === null || !edge.purposes.includes(plan.purpose)) continue;
        walked.add(edge.target);
        onward.push(edge.target);
        if (options.evidence) options.evidence.deepest_depth = Math.max(options.evidence.deepest_depth, depth);
        if (!canCompileVisual(edge.target) || !selected.includes(edge.target)) continue;
        if (edge.target === "bar" && VISUAL_ROLES.some(role =>
          role !== "category" && role !== "quantity" && plan.encodings[role].length > 0)) continue;
        const candidate = restyleVisualPlan(plan, edge.target);
        if (!candidate.annotations.length) continue;
        const rejected = validateVisualPlan(candidate, table, visuals);
        if (rejected.length) {
          options.rejected?.push(...rejected);
          continue;
        }
        if (source === "pie" && pieWholeRejected) continue;
        const floor = visualDepthFloor(publishedMarks[edge.target] ?? [], percentile);
        if (floor === null) continue;
        const rule = TYPE_RULES.get(edge.target);
        if (rule === undefined) throw new Error(`no role rules exist for ${edge.target}`);
        const eligible = candidate.encodings[rule.marks].length >= floor;
        if (options.evidence) {
          options.evidence.gate_floor_applied ??= false;
          if (!eligible) options.evidence.gate_floor_applied = true;
        }
        if (eligible) return { plan: candidate, depth, edge: [source, edge.target], floor };
      }
    }
    frontier = onward;
  }
  return null;
}
