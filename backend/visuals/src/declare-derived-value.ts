import { z } from "zod";
import { DerivedValueSchema } from "@idhazh/common-contracts/schemas/visual-data";
import type { DerivedValue } from "@idhazh/common-contracts/schemas/visual-data";
import { ELEMENT_ID_PATTERN } from "./declare-visual-elements.js";
import { VISUAL_ROLES, type VisualRole } from "./declare-visual-plan.js";
export { UNIT_TABLE_VERSION } from "./declare-visual-vocabulary.js";
export { DerivedValueSchema };
export type { DerivedValue };

export const DERIVED_VALUE_VERSION = "2026-10-27";
export const NEGATIVE_MAGNITUDE_VERSION = "2026-11-25";

export const ResolverCheckSchema = z.enum([
  "element_exists",
  "element_states_a_value",
  "element_states_a_unit",
  "type_has_role_rule",
  "units_commensurable",
  "target_is_a_different_unit",
  "conversion_is_exact",
  "one_unit_across_inputs",
  "measure_canonical_matches",
  "part_is_nonnegative",
  "two_inputs_at_least",
  "whole_is_not_nothing",
  "bins_are_a_distribution",
  "something_to_measure",
  "enough_values_for_bins",
  "values_have_spread",
  "interpretation_is_drawable",
  "size_is_positive",
]);
export type ResolverCheck = z.infer<typeof ResolverCheckSchema>;

const ElementIdSchema = z.string().max(22).regex(ELEMENT_ID_PATTERN);

const MODEL_LABEL_ROLES = new Set<VisualRole>(["category", "entity", "series"]);

export const DisplayedValueSchema = z
  .object({
    role: z.enum(VISUAL_ROLES).nullable(),
    element_id: ElementIdSchema.nullable(),
    derived: DerivedValueSchema.nullable(),
    model_text: z.string().nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.model_text !== null) {
      if (
        value.role === null ||
        !MODEL_LABEL_ROLES.has(value.role) ||
        value.element_id !== null ||
        value.derived !== null ||
        value.model_text.trim().length === 0
      ) {
        context.addIssue({
          code: "custom",
          message: "model wording is nonempty label text without source provenance",
        });
      }
      return;
    }
    if ((value.element_id === null) === (value.derived === null)) {
      context.addIssue({
        code: "custom",
        message:
          "a displayed value is an element the article wrote or a derived value with a chain",
      });
    }
  });
export type DisplayedValue = z.infer<typeof DisplayedValueSchema>;

export class DerivedValueError extends Error {
  constructor(
    readonly check: ResolverCheck,
    readonly detail: string,
  ) {
    super(detail);
    this.name = "DerivedValueError";
  }
}

export interface Resolution {
  values: DisplayedValue[];
  refusal: { check: ResolverCheck; detail: string } | null;
}
