import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { DisplayedValueSchema, DerivedValueError, DerivedValueSchema } from "../src/declare-derived-value.js";
import {
  VisualElementSchema,
  VisualElementTableSchema,
  type VisualElement,
} from "../src/declare-visual-elements.js";
import { VisualPlanSchema, VISUAL_ROLES, type VisualRole } from "../src/declare-visual-plan.js";
import { VisualsConfigSchema } from "../src/declare-visual-config.js";
import {
  convertElement,
  negativeMagnitude,
  resolveDisplayedValues,
  shareOfDeclaredWhole,
  sumOf,
} from "../src/resolve-visual-values.js";
import { measureDisplayedValues } from "../src/measure-visual-evidence.js";

function element(
  index: number,
  value: string,
  unit: string | null = "t",
  measureCanonical: string | null = null,
): VisualElement {
  return VisualElementSchema.parse({
    element_id: `quantity-${index}-${index + 1}`,
    kind: "quantity",
    span_start: index,
    span_end: index + 1,
    span_excerpt: "x",
    value,
    unit,
    sentence_index: 0,
    extractor: "regex",
    ...(measureCanonical === null
      ? {}
      : {
          measure: "reported output",
          measure_canonical: measureCanonical,
          label_source: "test-labeler",
          ledger_version: "2026-01-01",
        }),
  });
}

function table(elements: VisualElement[]) {
  const canonicalUrl = "https://example.com/article";
  return VisualElementTableSchema.parse({
    item_id: "example-01",
    url_key: createHash("sha256").update(canonicalUrl).digest("hex"),
    canonical_url: canonicalUrl,
    source_text_hash: "0".repeat(64),
    source_text_length: elements.length,
    elements,
    candidates_found: {
      quantity: elements.length,
      date: 0,
      entity: 0,
      place: 0,
      quote: 0,
      claim: 0,
    },
  });
}

function plan(
  type: "bar" | "pie" | "histogram",
  role: VisualRole,
  ids: string[],
  options: { whole?: string | null; negative?: string[] } = {},
) {
  const encodings = Object.fromEntries(
    VISUAL_ROLES.map((name) => [name, [] as string[]]),
  ) as unknown as Record<VisualRole, string[]>;
  encodings[role] = ids;
  const references = [
    ...ids,
    ...(options.whole ? [options.whole] : []),
    ...(options.negative ?? []),
  ];
  return VisualPlanSchema.parse({
    decision: "visual",
    purpose: type === "pie" ? "composition" : "comparison",
    type,
    declared_whole_element_id: options.whole ?? null,
    encodings,
    element_ids: [...new Set(references)],
    negative_magnitude_element_ids: options.negative ?? [],
    labels: [],
    display_labels: {},
    presentation: null,
    annotations: [],
    why: "The cited readings support this comparison.",
    title: "Reported values",
    caption: null,
    plan_version: "2026-11-25",
  });
}

const visuals = VisualsConfigSchema.parse({});

describe("native chart value resolution", () => {
  test("converts a long decimal exactly and records its source chain", () => {
    const source = element(0, "1.234567890123456789012345678901234567", "kt");

    const resolved = DerivedValueSchema.parse(convertElement(source, "t"));

    expect(resolved.value).toBe("1234.567890123456789012345678901234567");
    expect(resolved.inputs).toEqual([source.element_id]);
    expect(resolved.source_unit).toBe("kt");
    expect(resolved.unit).toBe("t");
    expect(resolved.unit_table_version).toBe("2026-09-09");
  });

  test("refuses a repeating unit conversion instead of rounding it", () => {
    let caught: unknown;
    try {
      convertElement(element(0, "1", "min"), "day");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DerivedValueError);
    expect((caught as DerivedValueError).check).toBe("conversion_is_exact");
  });

  test("uses fixed 28-digit decimal precision for shares", () => {
    const part = element(0, "1", "t", "output");
    const whole = element(1, "3", "t", "output");

    const share = DerivedValueSchema.parse(shareOfDeclaredWhole(part, whole));

    expect(share.value).toBe("33.33333333333333333333333333");
    expect(share.inputs).toEqual([part.element_id, whole.element_id]);
    expect(share.unit).toBe("%");
  });

  test("refuses a share of a zero whole", () => {
    const part = element(0, "0", "t", "output");
    const whole = element(1, "0", "t", "output");
    expect(() => shareOfDeclaredWhole(part, whole)).toThrow(DerivedValueError);
    try {
      shareOfDeclaredWhole(part, whole);
    } catch (error) {
      expect((error as DerivedValueError).check).toBe("whole_is_not_nothing");
    }
  });

  test("sums source decimals without converting them through binary floating point", () => {
    const first = element(0, "0.12345678901234567890123456789");
    const second = element(1, "0.12345678901234567890123456789");

    const total = DerivedValueSchema.parse(sumOf([first, second]));

    expect(total.value).toBe("0.24691357802469135780246913578");
    expect(total.inputs).toEqual([first.element_id, second.element_id]);

    const whole = element(2, "1");
    const tiny = element(3, `0.${"0".repeat(37)}1`);
    expect(sumOf([whole, tiny]).value).toBe(`1.${"0".repeat(37)}1`);
  });

  test("applies a selected negative magnitude without changing source text", () => {
    const source = element(0, "12.5", "t");

    const negative = DerivedValueSchema.parse(negativeMagnitude(source));

    expect(negative.value).toBe("-12.5");
    expect(negative.inputs).toEqual([source.element_id]);
    expect(negative.version).toBe("2026-11-25");
    expect(source.value).toBe("12.5");
  });

  test("normalizes a selected negative reading exactly in its original input chain", () => {
    const source = element(0, "4.2", "kt");

    const negative = DerivedValueSchema.parse(negativeMagnitude(source, "t"));

    expect(negative.value).toBe("-4200");
    expect(negative.inputs).toEqual([source.element_id]);
    expect(negative.source_unit).toBe("kt");
    expect(negative.unit).toBe("t");
    expect(negative.unit_table_version).toBe("2026-09-09");
  });

  test("converts mixed channel units and preserves Tier 1 values beside derived ones", () => {
    const first = element(0, "1", "t");
    const second = element(1, "2", "kt");
    const sourceTable = table([first, second]);
    const result = resolveDisplayedValues(
      plan("bar", "quantity", [first.element_id, second.element_id]),
      sourceTable,
      visuals,
    );

    expect(result.refusal).toBeNull();
    expect(result.values.map((value) => value.element_id)).toEqual([first.element_id, null]);
    expect(result.values[1]?.derived?.value).toBe("2000");
    expect(result.values[1]?.derived?.inputs).toEqual([second.element_id]);
  });

  test("bins use half-open intervals except for the closed last interval", () => {
    const elements = ["0", "1", "2", "3"].map((value, index) => element(index, value));
    const result = resolveDisplayedValues(
      plan(
        "histogram",
        "bins",
        elements.map((one) => one.element_id),
      ),
      table(elements),
      visuals,
    );

    expect(result.refusal).toBeNull();
    expect(result.values.map((value) => value.derived?.value)).toEqual(["1", "1", "2"]);
    expect(result.values.map((value) => value.derived?.bin_lower)).toEqual(["0", "1", "2"]);
    expect(result.values.map((value) => value.derived?.bin_upper)).toEqual(["1", "2", "3"]);
    expect(result.values.every((value) => value.derived?.inputs.length)).toBe(true);
  });

  test("histograms normalize mixed units before recording bin bounds and source ids", () => {
    const elements = [
      element(0, "1000", "t"),
      element(1, "2", "kt"),
      element(2, "3000", "t"),
      element(3, "4", "kt"),
    ];
    const result = resolveDisplayedValues(
      plan(
        "histogram",
        "bins",
        elements.map((one) => one.element_id),
      ),
      table(elements),
      visuals,
    );

    expect(result.refusal).toBeNull();
    expect(
      result.values.map((value) => [
        value.derived?.bin_lower,
        value.derived?.bin_upper,
        value.derived?.value,
        value.derived?.inputs,
      ]),
    ).toEqual([
      ["1000", "2000", "1", [elements[0]!.element_id]],
      ["2000", "3000", "1", [elements[1]!.element_id]],
      ["3000", "4000", "2", [elements[2]!.element_id, elements[3]!.element_id]],
    ]);
  });

  test("refuses a histogram with an empty interior bin and distinguishes its cause", () => {
    const elements = ["0", "0.1", "0.2", "0.3", "10"].map((value, index) =>
      element(index, value),
    );
    const result = resolveDisplayedValues(
      plan(
        "histogram",
        "bins",
        elements.map((one) => one.element_id),
      ),
      table(elements),
      visuals,
    );

    expect(result.values).toEqual([]);
    expect(result.refusal?.check).toBe("values_have_spread");
  });

  test("measures exact provenance coverage and leaves empty rates null", () => {
    const first = element(0, "1", "t");
    const second = element(1, "2", "kt");
    const sourceTable = table([first, second]);
    const resolved = resolveDisplayedValues(
      plan("bar", "quantity", [first.element_id, second.element_id]),
      sourceTable,
      visuals,
    );
    const evidence = measureDisplayedValues(resolved.values, sourceTable);

    expect(evidence).toEqual({
      displayed_values: 2,
      derived_values: 1,
      trusted_values: 2,
      derived_value_rate: 0.5,
      trusted_data_ratio: 1,
    });
    expect(measureDisplayedValues([], sourceTable)).toEqual({
      displayed_values: 0,
      derived_values: 0,
      trusted_values: 0,
      derived_value_rate: null,
      trusted_data_ratio: null,
    });
  });

  test("rejects a displayed figure that has zero or two origins", () => {
    expect(() =>
      DisplayedValueSchema.parse({
        role: "quantity",
        element_id: null,
        derived: null,
        model_text: null,
      }),
    ).toThrow();
    expect(() =>
      DisplayedValueSchema.parse({
        role: "quantity",
        element_id: "quantity-0-1",
        derived: {
          function: "negative_magnitude",
          version: "2026-11-25",
          inputs: ["quantity-0-1"],
          value: "-1",
          unit: "t",
          source_unit: null,
          unit_table_version: null,
          bin_lower: null,
          bin_upper: null,
        },
        model_text: null,
      }),
    ).toThrow();
  });
});
