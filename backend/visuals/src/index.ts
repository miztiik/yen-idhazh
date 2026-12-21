/** Which native chart inputs, validation and compilation can a worker use? */
export { VisualPlanSchema, VISUAL_ROLES } from "./declare-visual-plan";
export type { VisualPlan, VisualPurpose, VisualRole, VisualType } from "./declare-visual-plan";
export { PLAN_VOCABULARY_VERSION } from "./declare-visual-vocabulary";
export type { VisualDowngradeEdge } from "./declare-visual-vocabulary";
export { VisualElementSchema, VisualElementTableSchema } from "./declare-visual-elements";
export type { VisualElement, VisualElementTable } from "./declare-visual-elements";
export { readVisualElementValue } from "./read-visual-element";
export { extractDigestVisualElements, SpanDriftError } from "./extract-digest-visual-elements";
export type {
  DigestElementLabelKinds, DigestElementMention, DigestVisualElementInput,
} from "./extract-digest-visual-elements";
export { measureDigestVisualExtractionHealth } from "./measure-digest-visual-extraction-health";
export type {
  DigestVisualElementClass, DigestVisualExtractionHealth, DigestVisualExtractionSettings,
} from "./measure-digest-visual-extraction-health";
export { VisualsConfigSchema } from "./declare-visual-config";
export type { VisualsConfig } from "./declare-visual-config";
export { validateVisualPlan } from "./validate-visual-plan";
export type { VisualPlanRejection } from "./validate-visual-plan";
export { canCompileVisual } from "./compile-visual-capabilities";
export { VisualCompileError } from "./compile-visual-labels";
export { compileVisualChart } from "./compile-visual-chart";
export type { CompiledVisualChart } from "./compile-visual-chart";
export { downgradeVisualPlan, visualDepthFloor } from "./downgrade-visual-plan";
export type { VisualDowngrade, VisualDowngradeEvidence } from "./downgrade-visual-plan";
export { serializeVisualData } from "@idhazh/common-contracts/serialize-visual-data";
