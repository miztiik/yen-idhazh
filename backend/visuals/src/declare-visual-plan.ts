/** What a visual plan can name without carrying its own drawing data. */
import { z } from "zod";
import { AxisTitlesSchema, VisualTypeSchema } from "@idhazh/common-contracts/schemas/visual-data";
export { AxisTitlesSchema, VisualTypeSchema };

export const VISUAL_ROLES = [
  "category",
  "quantity",
  "quantity_x",
  "time",
  "series",
  "size",
  "bins",
  "entity",
  "event_label",
] as const;

export const VisualRoleSchema = z.enum(VISUAL_ROLES);
export type VisualRole = z.infer<typeof VisualRoleSchema>;

export type VisualType = z.infer<typeof VisualTypeSchema>;

export const VisualPurposeSchema = z.enum([
  "comparison",
  "trend",
  "relationship",
  "change",
  "composition",
  "distribution",
  "sequence",
  "detail",
  "emphasis",
]);
export type VisualPurpose = z.infer<typeof VisualPurposeSchema>;

export const PlanDecisionSchema = z.enum(["visual", "none"]);
export type PlanDecision = z.infer<typeof PlanDecisionSchema>;

export const PLAN_ELEMENT_ID_PATTERN =
  /^[a-z]{1,8}-[0-9]{1,6}-[0-9]{1,6}$/;
const PlanElementIdSchema = z.string().regex(PLAN_ELEMENT_ID_PATTERN);
const PlanVersionSchema = z.string().max(19).regex(
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/,
);
function boundedText(maximum: number) {
  return z.string().refine(
    value => Array.from(value).length >= 1 && Array.from(value).length <= maximum,
    `text must contain between 1 and ${maximum} characters`,
  );
}
const PlanTitleSchema = boundedText(80);

export const PlanEncodingsSchema = z.object({
  category: z.array(PlanElementIdSchema).max(8),
  quantity: z.array(PlanElementIdSchema).max(8),
  quantity_x: z.array(PlanElementIdSchema).max(8),
  time: z.array(PlanElementIdSchema).max(8),
  series: z.array(PlanElementIdSchema).max(8),
  size: z.array(PlanElementIdSchema).max(8),
  bins: z.array(PlanElementIdSchema).max(8),
  entity: z.array(PlanElementIdSchema).max(8),
  event_label: z.array(PlanElementIdSchema).max(8),
}).strict();
if (Object.keys(PlanEncodingsSchema.shape).join("\0") !== VISUAL_ROLES.join("\0")) {
  throw new TypeError("visual encoding fields and the visual-role vocabulary differ");
}

export const ChartPresentationSchema = z.object({
  axis_titles: AxisTitlesSchema.nullable().default(null),
  category: z.array(PlanTitleSchema).max(8).default([]),
  entity: z.array(PlanTitleSchema).max(8).default([]),
  series: z.array(PlanTitleSchema).max(8).default([]),
}).strict();

function firstNonEmptyRole(encodings: z.infer<typeof PlanEncodingsSchema>): string | null {
  for (const role of VISUAL_ROLES) {
    if (encodings[role].length > 0) return `encodings.${role}`;
  }
  return null;
}

export const VisualPlanSchema = z.object({
  version: PlanVersionSchema.default("2026-11-25"),
  decision: PlanDecisionSchema,
  purpose: VisualPurposeSchema.nullable(),
  type: VisualTypeSchema.nullable(),
  declared_whole_element_id: PlanElementIdSchema.nullable().default(null),
  encodings: PlanEncodingsSchema,
  element_ids: z.array(PlanElementIdSchema).max(32).default([]),
  negative_magnitude_element_ids: z.array(PlanElementIdSchema).max(32).default([]),
  labels: z.array(PlanElementIdSchema).max(10).default([]),
  display_labels: z.record(PlanElementIdSchema, PlanTitleSchema)
    .refine(labels => Object.keys(labels).length <= 32)
    .default({}),
  presentation: ChartPresentationSchema.nullable().default(null),
  annotations: z.array(PlanElementIdSchema).max(4).default([]),
  why: boundedText(240),
  title: PlanTitleSchema.nullable(),
  caption: boundedText(200).nullable(),
  confidence: z.number().finite().min(0).max(1).nullable().default(null),
  plan_version: PlanVersionSchema,
}).strict().superRefine((plan, context) => {
  if (plan.decision === "none") {
    const emptyFields: readonly [string, unknown][] = [
      ["purpose", plan.purpose],
      ["type", plan.type],
      ["title", plan.title],
      ["caption", plan.caption],
      ["presentation", plan.presentation],
    ];
    for (const [field, value] of emptyFields) {
      if (value !== null) {
        context.addIssue({
          code: "custom",
          path: [field],
          message: `a plan that declines carries no ${field}`,
        });
        return;
      }
    }
    const nonEmptyRole = firstNonEmptyRole(plan.encodings);
    if (nonEmptyRole !== null) {
      context.addIssue({
        code: "custom",
        path: ["encodings", nonEmptyRole.slice("encodings.".length)],
        message: `a plan that declines cites no ${nonEmptyRole}`,
      });
      return;
    }
    for (const [field, value] of [
      ["element_ids", plan.element_ids],
      ["negative_magnitude_element_ids", plan.negative_magnitude_element_ids],
      ["labels", plan.labels],
      ["display_labels", plan.display_labels],
      ["annotations", plan.annotations],
    ] as const) {
      if (Array.isArray(value) ? value.length > 0 : Object.keys(value).length > 0) {
        context.addIssue({
          code: "custom",
          path: [field],
          message: `a plan that declines cites no ${field}`,
        });
        return;
      }
    }
  } else {
    for (const field of ["purpose", "type", "title"] as const) {
      if (plan[field] === null) {
        context.addIssue({
          code: "custom",
          path: [field],
          message: `a plan that proposes a visual states its ${field}`,
        });
        return;
      }
    }
    if (plan.element_ids.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["element_ids"],
        message: "a plan that proposes a visual cites the elements it draws from",
      });
      return;
    }
  }

  const declared = new Set(plan.element_ids);
  const references: [string, readonly string[]][] = [
    ["labels", plan.labels],
    ["annotations", plan.annotations],
    ["negative_magnitude_element_ids", plan.negative_magnitude_element_ids],
  ];
  for (const role of VISUAL_ROLES) {
    references.push([`encodings.${role}`, plan.encodings[role]]);
  }
  if (plan.declared_whole_element_id !== null) {
    references.push(["declared_whole_element_id", [plan.declared_whole_element_id]]);
  }
  for (const [field, ids] of references) {
    if (ids.some(id => !declared.has(id))) {
      context.addIssue({
        code: "custom",
        path: [field],
        message: `${field} cites an element the plan did not declare`,
      });
      return;
    }
  }

  const negativeIds = plan.negative_magnitude_element_ids;
  if (
    new Set(negativeIds).size !== negativeIds.length ||
    negativeIds.some(id => !id.startsWith("quantity-"))
  ) {
    context.addIssue({
      code: "custom",
      path: ["negative_magnitude_element_ids"],
      message: "negative_magnitude_element_ids names distinct source quantities",
    });
    return;
  }

  const labelIds = new Set([
    ...plan.encodings.category,
    ...plan.encodings.entity,
    ...plan.encodings.series,
  ]);
  if (Object.keys(plan.display_labels).some(id => !labelIds.has(id))) {
    context.addIssue({
      code: "custom",
      path: ["display_labels"],
      message: "display_labels must name a drawn label element",
    });
    return;
  }
  if (
    plan.presentation !== null &&
    (plan.encodings.category.length > 0 ||
      plan.encodings.entity.length > 0 ||
      plan.encodings.series.length > 0)
  ) {
    context.addIssue({
      code: "custom",
      path: ["presentation"],
      message: "model wording and source label channels cannot be mixed",
    });
  }
});

export type VisualPlan = z.infer<typeof VisualPlanSchema>;
