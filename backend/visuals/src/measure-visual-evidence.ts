import type { ChartEvidence } from "@idhazh/common-contracts/schemas/visual-decision";
import type { VisualElementTable } from "./declare-visual-elements.js";
import type { DisplayedValue } from "./declare-derived-value.js";

export type { ChartEvidence };

export function derivedValuesCount(values: readonly DisplayedValue[]): number {
  return values.reduce((total, value) => total + Number(value.derived !== null), 0);
}

export function derivedValueRate(values: readonly DisplayedValue[]): number | null {
  return values.length === 0 ? null : derivedValuesCount(values) / values.length;
}

export function trustedValuesCount(
  values: readonly DisplayedValue[],
  table: VisualElementTable,
): number {
  const known = new Set(table.elements.map((element) => element.element_id));
  return values.reduce((total, value) => {
    if (value.element_id !== null) return total + Number(known.has(value.element_id));
    if (value.derived !== null) {
      return total + Number(value.derived.inputs.every((cited) => known.has(cited)));
    }
    return total;
  }, 0);
}

export function trustedDataRatio(
  values: readonly DisplayedValue[],
  table: VisualElementTable,
): number | null {
  return values.length === 0 ? null : trustedValuesCount(values, table) / values.length;
}

export function measureDisplayedValues(
  values: readonly DisplayedValue[],
  table: VisualElementTable,
): ChartEvidence {
  const displayed = values.length;
  const derived = derivedValuesCount(values);
  const trusted = trustedValuesCount(values, table);
  return {
    displayed_values: displayed,
    derived_values: derived,
    trusted_values: trusted,
    derived_value_rate: displayed === 0 ? null : derived / displayed,
    trusted_data_ratio: displayed === 0 ? null : trusted / displayed,
  };
}
