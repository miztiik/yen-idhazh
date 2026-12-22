import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { VisualsConfigSchema } from "../src/declare-visual-config";
import {
  type VisualElement,
  type VisualElementTable,
  VisualElementSchema,
} from "../src/declare-visual-elements";
import {
  VISUAL_ROLES,
  VisualPlanSchema,
  type VisualPlan,
} from "../src/declare-visual-plan";
import {
  readVisualElementTable,
  readVisualElementValue,
} from "../src/read-visual-element";
import { validateVisualPlan } from "../src/validate-visual-plan";

const ARTICLE_URL = "https://example.test/article";

function makeElement(input: {
  kind: VisualElement["kind"];
  start: number;
  excerpt: string;
  value: string | null;
  unit?: string | null;
  entity?: string | null;
  measure?: string | null;
  measureCanonical?: string | null;
}): VisualElement {
  const end = input.start + Array.from(input.excerpt).length;
  return VisualElementSchema.parse({
    element_id: `${input.kind}-${input.start}-${end}`,
    kind: input.kind,
    span_start: input.start,
    span_end: end,
    span_excerpt: input.excerpt,
    value: input.value,
    unit: input.unit ?? null,
    sentence_index: 0,
    extractor: "regex",
    ...(input.entity === undefined
      ? {}
      : {
          entity: input.entity,
          label_source: "test-labeler",
          ledger_version: "2026-11-22",
        }),
    ...(input.measure === undefined ? {} : { measure: input.measure }),
    ...(input.measureCanonical === undefined
      ? {}
      : { measure_canonical: input.measureCanonical }),
  });
}

function makeTable(elements: readonly VisualElement[]): VisualElementTable {
  const ordered = [...elements].sort((one, other) => one.span_start - other.span_start);
  const counts: Record<string, number> = {};
  for (const element of ordered) counts[element.kind] = (counts[element.kind] ?? 0) + 1;
  const urlKey = createHash("sha256").update(ARTICLE_URL, "utf8").digest("hex");
  return readVisualElementTable({
    item_id: "world-123",
    url_key: urlKey,
    canonical_url: ARTICLE_URL,
    source_text_hash: "0".repeat(64),
    source_text_length: ordered.at(-1)?.span_end ?? 0,
    elements: ordered,
    candidates_found: counts,
  });
}

function makePlan(
  type: NonNullable<VisualPlan["type"]>,
  elements: readonly VisualElement[],
  encodingChanges: Partial<VisualPlan["encodings"]>,
  changes: Record<string, unknown> = {},
): VisualPlan {
  const encodings = Object.fromEntries(
    VISUAL_ROLES.map(role => [role, [] as string[]]),
  ) as VisualPlan["encodings"];
  for (const [role, ids] of Object.entries(encodingChanges)) {
    if (ids !== undefined) encodings[role as keyof typeof encodings] = ids;
  }
  return VisualPlanSchema.parse({
    decision: "visual",
    purpose: type === "scatter" || type === "bubble" ? "relationship" : "comparison",
    type,
    encodings,
    element_ids: elements.map(element => element.element_id),
    why: "The source supports this comparison.",
    title: "Source comparison",
    caption: null,
    plan_version: "2026-11-22",
    ...changes,
  });
}

function barInputs(options: {
  mismatchFirstValue?: boolean;
  incompatibleUnits?: boolean;
  extraBin?: boolean;
} = {}): { plan: VisualPlan; table: VisualElementTable } {
  const categories = ["Norway", "Sweden", "Denmark"].map((name, index) =>
    makeElement({
      kind: "entity",
      start: index * 8,
      excerpt: name,
      value: null,
      entity: name.toLowerCase(),
    }),
  );
  const quantities = ["10 MW", "20 MW", "30 MW"].map((excerpt, index) =>
    makeElement({
      kind: "quantity",
      start: 30 + index * 8,
      excerpt,
      value: `${(index + 1) * 10}`,
      unit: options.incompatibleUnits && index === 1 ? "kg" : "MW",
    }),
  );
  if (options.mismatchFirstValue) {
    quantities[0] = makeElement({
      kind: "quantity",
      start: 30,
      excerpt: "10 MW",
      value: "11",
      unit: "MW",
    });
  }
  const elements = [...categories, ...quantities];
  const encodings: Partial<VisualPlan["encodings"]> = {
    category: categories.map(element => element.element_id),
    quantity: quantities.map(element => element.element_id),
  };
  if (options.extraBin) encodings.bins = [quantities[0]!.element_id];
  return {
    plan: makePlan("bar", elements, encodings),
    table: makeTable(elements),
  };
}

const DEFAULT_VISUALS = VisualsConfigSchema.parse({});

describe("native visual-plan validation", () => {
  test("accepts a source-backed bar and historical shape defaults", () => {
    const { plan, table } = barInputs();
    expect(validateVisualPlan(plan, table, DEFAULT_VISUALS)).toEqual([]);

    const historicalPlan = VisualPlanSchema.parse({
      ...plan,
      negative_magnitude_element_ids: undefined,
      labels: undefined,
      display_labels: undefined,
      presentation: undefined,
      annotations: undefined,
    });
    expect(historicalPlan.negative_magnitude_element_ids).toEqual([]);
    expect(historicalPlan.presentation).toBeNull();
    expect(historicalPlan.version).toBe("2026-11-25");

    const historicalTable = readVisualElementTable({
      item_id: "world-123",
      url_key: createHash("sha256").update(ARTICLE_URL, "utf8").digest("hex"),
      canonical_url: ARTICLE_URL,
      source_text_hash: "0".repeat(64),
      source_text_length: 0,
      candidates_found: {},
    });
    expect(historicalTable.elements).toEqual([]);
    expect(historicalTable.version).toBe("2026-09-15T19:40");

    const historicalElement = VisualElementSchema.parse({
      element_id: "quantity-0-5",
      kind: "quantity",
      span_start: 0,
      span_end: 5,
      span_excerpt: "10 MW",
      value: "10",
      unit: "MW",
      sentence_index: 0,
      extractor: "regex",
    });
    expect(historicalElement.entity).toBeNull();
    expect(historicalElement.label_source).toBeNull();
  });

  test("reports independent refusals in the persisted check order", () => {
    const { plan, table } = barInputs({ extraBin: true });
    const stale = VisualPlanSchema.parse({
      ...plan,
      plan_version: "2026-01-01",
      title: "Comparison of 999",
    });
    expect(validateVisualPlan(stale, table, DEFAULT_VISUALS).map(value => value.check)).toEqual([
      "roles_valid_for_type",
      "numerals_matched",
      "plan_version_current",
    ]);
  });

  test("re-reads each cited numeric source span instead of trusting its value", () => {
    const { plan, table } = barInputs({ mismatchFirstValue: true });
    expect(validateVisualPlan(plan, table, DEFAULT_VISUALS)[0]).toEqual({
      check: "no_invented_values",
      detail: `${plan.encodings.quantity[0]!} states 11 and its own characters read as 10`,
    });
  });

  test("accepts grouped source quantities in the retained wind plan", () => {
    const plan = VisualPlanSchema.parse(JSON.parse(readFileSync(
      new URL("../../../tests/fixtures/visual-validator/plans/passes.json", import.meta.url),
      "utf8",
    )));
    const table = readVisualElementTable(JSON.parse(readFileSync(
      new URL("../../../tests/fixtures/visual-validator/tables/wind.json", import.meta.url),
      "utf8",
    )));
    expect(readVisualElementValue("quantity", "1,200 MW")).toBe("1200");
    expect(readVisualElementValue("quantity", "$1,234.50 million")).toBe("1234500000");
    expect(validateVisualPlan(plan, table, DEFAULT_VISUALS).map(value => value.check)).toEqual([
      "plan_version_current",
    ]);
  });

  test("keeps unit compatibility separate from exact displayed values", () => {
    const { plan, table } = barInputs({ incompatibleUnits: true });
    expect(validateVisualPlan(plan, table, DEFAULT_VISUALS)[0]).toEqual({
      check: "units_convertible",
      detail: `the quantity channel measures MW in ${plan.encodings.quantity[0]!} and kg in ${plan.encodings.quantity[1]!}, which do not convert`,
    });
  });

  test("checks exact mixed-unit composition without floating-point rounding", () => {
    const whole = makeElement({
      kind: "quantity",
      start: 0,
      excerpt: "6 kt",
      value: "6",
      unit: "kt",
    });
    const parts = [
      makeElement({
        kind: "quantity",
        start: 10,
        excerpt: "1000 t",
        value: "1000",
        unit: "t",
      }),
      makeElement({
        kind: "quantity",
        start: 20,
        excerpt: "2 kt",
        value: "2",
        unit: "kt",
      }),
      makeElement({
        kind: "quantity",
        start: 30,
        excerpt: "3 kt",
        value: "3",
        unit: "kt",
      }),
    ];
    const series = ["North", "Central", "South"].map((name, index) =>
      makeElement({
        kind: "entity",
        start: 40 + index * 10,
        excerpt: name,
        value: null,
      }),
    );
    const elements = [whole, ...parts, ...series];
    const plan = makePlan(
      "stacked_bar",
      elements,
      {
        category: [whole.element_id],
        quantity: parts.map(element => element.element_id),
        series: series.map(element => element.element_id),
      },
      {
        declared_whole_element_id: whole.element_id,
        title: "Measured whole",
      },
    );
    expect(validateVisualPlan(plan, makeTable(elements), DEFAULT_VISUALS)).toEqual([]);
  });

  test("requires each relationship point to carry linked, distinct measures", () => {
    const entities = ["Alpha", "Beta", "Gamma"].map((name, index) =>
      makeElement({
        kind: "entity",
        start: index * 10,
        excerpt: name,
        value: null,
        entity: name.toLowerCase(),
      }),
    );
    const horizontal = [1, 2, 3].map((value, index) =>
      makeElement({
        kind: "quantity",
        start: 40 + index * 8,
        excerpt: `${value} MW`,
        value: `${value}`,
        unit: "MW",
        entity: index === 2 ? "someone-else" : entities[index]!.entity!,
      }),
    );
    const vertical = [4, 5, 6].map((value, index) =>
      makeElement({
        kind: "quantity",
        start: 70 + index * 8,
        excerpt: `${value} GW`,
        value: `${value}`,
        unit: "GW",
        entity: entities[index]!.entity!,
      }),
    );
    const elements = [...entities, ...horizontal, ...vertical];
    const plan = makePlan("scatter", elements, {
      entity: entities.map(element => element.element_id),
      quantity_x: horizontal.map(element => element.element_id),
      quantity: vertical.map(element => element.element_id),
    });
    expect(validateVisualPlan(plan, makeTable(elements), DEFAULT_VISUALS)[0]).toEqual({
      check: "roles_valid_for_type",
      detail: "scatter measures cover different entities or lack source entity links",
    });
  });

  test("keeps all historical type names readable while refusing those without rules", () => {
    const { plan, table } = barInputs();
    const historicalType = VisualPlanSchema.parse({
      ...plan,
      type: "comparison",
      purpose: "comparison",
    });
    expect(validateVisualPlan(historicalType, table, DEFAULT_VISUALS)[0]).toEqual({
      check: "roles_valid_for_type",
      detail: "comparison has no role rule in vocabulary 2026-11-22 yet",
    });
    expect(
      VisualsConfigSchema.parse({
        type_selection_enabled: false,
        enabled_types: ["comparison"],
      }).enabled_types,
    ).toEqual(["comparison"]);
  });

  test("uses full Unicode case folding when preserving distinct pie labels", () => {
    const categories = [
      makeElement({ kind: "entity", start: 0, excerpt: "\u13a0", value: null }),
      makeElement({ kind: "entity", start: 5, excerpt: "\uab70", value: null }),
    ];
    const quantities = [
      makeElement({ kind: "quantity", start: 10, excerpt: "10 MW", value: "10", unit: "MW" }),
      makeElement({ kind: "quantity", start: 20, excerpt: "20 MW", value: "20", unit: "MW" }),
    ];
    const elements = [...categories, ...quantities];
    const plan = makePlan(
      "pie",
      elements,
      {
        category: categories.map(element => element.element_id),
        quantity: quantities.map(element => element.element_id),
      },
      { purpose: "composition" },
    );

    expect(validateVisualPlan(plan, makeTable(elements), DEFAULT_VISUALS)[0]).toEqual({
      check: "roles_valid_for_type",
      detail: "pie category names remain distinct after sanitizing",
    });
  });

  test("reports missing elements and invalid channels without echoing source text", () => {
    const { plan, table } = barInputs();
    const missing = VisualPlanSchema.parse({
      ...plan,
      element_ids: [...plan.element_ids, "quantity-9999-10000"],
    });
    expect(validateVisualPlan(missing, table, DEFAULT_VISUALS)[0]?.check).toBe("element_exists");

    const invalidCategory = VisualPlanSchema.parse({
      ...plan,
      encodings: {
        ...plan.encodings,
        category: [plan.encodings.quantity[0]!],
      },
    });
    expect(validateVisualPlan(invalidCategory, table, DEFAULT_VISUALS)[0]?.check).toBe(
      "semantically_compatible",
    );
    expect(validateVisualPlan(invalidCategory, table, DEFAULT_VISUALS)[0]?.detail).toContain(
      "is a quantity in the category channel",
    );
  });

  test("rejects repeated channel references and underfilled charts by their own checks", () => {
    const { plan, table } = barInputs();
    const repeated = VisualPlanSchema.parse({
      ...plan,
      encodings: {
        ...plan.encodings,
        category: [plan.encodings.category[0]!, plan.encodings.category[0]!, ...plan.encodings.category.slice(1)],
      },
    });
    expect(validateVisualPlan(repeated, table, DEFAULT_VISUALS).map(value => value.check)).toContain(
      "no_duplicate_in_role",
    );

    const tooSmallCategories = table.elements
      .filter(element => element.kind === "entity")
      .slice(0, 2);
    const tooSmallQuantities = table.elements
      .filter(element => element.kind === "quantity")
      .slice(0, 2);
    const tooSmallElements = [...tooSmallCategories, ...tooSmallQuantities];
    const tooSmall = makePlan(
      "bar",
      tooSmallElements,
      {
        category: tooSmallCategories.map(element => element.element_id),
        quantity: tooSmallQuantities.map(element => element.element_id),
      },
    );
    expect(
      validateVisualPlan(tooSmall, makeTable(tooSmallElements), DEFAULT_VISUALS).map(
        value => value.check,
      ),
    ).toContain("enough_data");
  });

  test("re-reads calendar and scaled numeric spans with exact values", () => {
    expect(readVisualElementValue("date", "24 August 2026")).toBe("2026-08-24");
    expect(readVisualElementValue("date", "February 31, 2026")).toBeNull();
    expect(readVisualElementValue("quantity", "4.2 billion")).toBe("4200000000");
    expect(readVisualElementValue("quantity", "4.2 billion billion")).toBeNull();
  });

  test("rejects the retired config knob rather than silently ignoring it", () => {
    expect(() => VisualsConfigSchema.parse({ canvas_width: 800 })).toThrow(
      "visuals.canvas_width is gone and nothing replaces it",
    );
  });
});
