/** Which native chart inputs, validation and compilation can a worker use? */
export { VisualPlanSchema, VISUAL_ROLES } from "./declare-visual-plan";
export type { VisualPlan, VisualRole, VisualType } from "./declare-visual-plan";
export { VisualElementSchema, VisualElementTableSchema } from "./declare-visual-elements";
export type { VisualElement, VisualElementTable } from "./declare-visual-elements";
export { VisualsConfigSchema } from "./declare-visual-config";
export type { VisualsConfig } from "./declare-visual-config";
export { validateVisualPlan } from "./validate-visual-plan";
export type { VisualPlanRejection } from "./validate-visual-plan";
export { canCompileVisual } from "./compile-visual-capabilities";
export { VisualCompileError } from "./compile-visual-labels";
export { compileVisualChart } from "./compile-visual-chart";
export type { CompiledVisualChart } from "./compile-visual-chart";
export { serializeVisualData } from "@idhazh/common-contracts/serialize-visual-data";
