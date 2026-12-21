import Decimal from "decimal.js";
import {
  DERIVED_VALUE_VERSION,
  DerivedValueError,
  DerivedValueSchema,
  NEGATIVE_MAGNITUDE_VERSION,
  type DerivedValue,
  type DisplayedValue,
  type Resolution,
  type ResolverCheck,
} from "./declare-derived-value.js";
import type { VisualElement, VisualElementTable } from "./declare-visual-elements.js";
import type { VisualsConfig } from "./declare-visual-config.js";
import { VISUAL_ROLES, type VisualPlan, type VisualRole } from "./declare-visual-plan.js";
import {
  TYPE_RULES,
  UNIT_DIMENSIONS,
  UNIT_TABLE_VERSION,
  VALUE_ROLES,
  commensurable,
} from "./declare-visual-vocabulary.js";

type Rational = { numerator: bigint; denominator: bigint };

const SHARE_PRECISION = 28;
const HUNDRED = "100";
const VALUE_ROLE_SET = new Set<VisualRole>(VALUE_ROLES);

const ExactDecimal = Decimal.clone({
  precision: SHARE_PRECISION,
  rounding: Decimal.ROUND_HALF_EVEN,
});

function fail(check: ResolverCheck, detail: string): never {
  throw new DerivedValueError(check, detail);
}

function plain(value: Decimal): string {
  if (value.isZero()) return value.isNegative() ? "-0" : "0";
  return value.toFixed().replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

function quantity(element: VisualElement): Decimal {
  if (element.value === null || element.value === undefined) {
    return fail(
      "element_states_a_value",
      `${element.element_id} states no value and cannot be drawn`,
    );
  }
  try {
    return new ExactDecimal(element.value);
  } catch {
    return fail("element_states_a_value", `${element.element_id} does not read as a number`);
  }
}
function rational(value: string): Rational {
  const match = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(value);
  if (!match) throw new Error("value is not a finite decimal");
  const fractional = match[3] ?? "";
  const sign = match[1] === "-" ? -1n : 1n;
  return reduce({
    numerator: sign * BigInt(`${match[2]}${fractional}`),
    denominator: 10n ** BigInt(fractional.length),
  });
}

function reduce(value: Rational): Rational {
  let numerator = value.numerator;
  let denominator = value.denominator;
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const divisor = gcd(numerator < 0n ? -numerator : numerator, denominator);
  return { numerator: numerator / divisor, denominator: denominator / divisor };
}

function gcd(left: bigint, right: bigint): bigint {
  while (right !== 0n) [left, right] = [right, left % right];
  return left;
}

function multiply(left: Rational, right: Rational): Rational {
  return reduce({
    numerator: left.numerator * right.numerator,
    denominator: left.denominator * right.denominator,
  });
}

function add(left: Rational, right: Rational): Rational {
  return reduce({
    numerator:
      left.numerator * right.denominator + right.numerator * left.denominator,
    denominator: left.denominator * right.denominator,
  });
}

function divide(left: Rational, right: Rational): Rational {
  return reduce({
    numerator: left.numerator * right.denominator,
    denominator: left.denominator * right.numerator,
  });
}

function exactDecimal(value: Rational): string {
  let denominator = value.denominator;
  let twos = 0;
  let fives = 0;
  while (denominator % 2n === 0n) {
    denominator /= 2n;
    twos += 1;
  }
  while (denominator % 5n === 0n) {
    denominator /= 5n;
    fives += 1;
  }
  if (denominator !== 1n) {
    throw new DerivedValueError(
      "conversion_is_exact",
      "unit conversion does not state exactly, and rounding it here would add a digit nobody declared",
    );
  }

  const places = Math.max(twos, fives);
  const scaled =
    value.numerator *
    2n ** BigInt(places - twos) *
    5n ** BigInt(places - fives);
  const negative = scaled < 0n;
  const digits = (negative ? -scaled : scaled).toString().padStart(places + 1, "0");
  const rendered =
    places === 0
      ? digits
      : `${digits.slice(0, -places)}.${digits.slice(-places)}`.replace(/0+$/, "").replace(/\.$/, "");
  const nonzero = rendered.replace(".", "").replace(/^0+/, "") !== "";
  return `${negative && nonzero ? "-" : ""}${rendered}`;
}

function chooseTargetUnit(elements: readonly VisualElement[]): string | null {
  const units = new Set(elements.map((element) => element.unit));
  if (units.size < 2) return null;
  if ([...units].some((unit) => unit === null || UNIT_DIMENSIONS[unit] === undefined)) {
    return fail(
      "units_commensurable",
      "this channel mixes units the conversion table does not hold, which units_convertible refuses",
    );
  }
  const named = [...units] as string[];
  return named.sort((left, right) => {
    const scaleOrder = new ExactDecimal(UNIT_DIMENSIONS[left]![1]).cmp(
      UNIT_DIMENSIONS[right]![1],
    );
    return scaleOrder || (left < right ? -1 : left > right ? 1 : 0);
  })[0]!;
}

function moveQuantity(element: VisualElement, sourceUnit: string, target: string): string {
  const sourceValue = quantity(element);
  const sourceScale = UNIT_DIMENSIONS[sourceUnit]?.[1];
  const targetScale = UNIT_DIMENSIONS[target]?.[1];
  if (sourceScale === undefined || targetScale === undefined) {
    return fail("units_commensurable", `${sourceUnit} and ${target} do not measure the same thing`);
  }
  try {
    const converted = exactDecimal(
      divide(multiply(rational(element.value!), rational(sourceScale)), rational(targetScale)),
    );
    return sourceValue.isZero() && sourceValue.isNegative() ? "-0" : converted;
  } catch (error) {
    if (error instanceof DerivedValueError) throw error;
    return fail("conversion_is_exact", `${sourceUnit} to ${target} does not state exactly`);
  }
}

function derivedValue(
  value: Omit<DerivedValue, "source_unit" | "unit_table_version"> &
    Partial<Pick<DerivedValue, "source_unit" | "unit_table_version">>,
): DerivedValue {
  return DerivedValueSchema.parse({
    ...value,
    source_unit: value.source_unit ?? null,
    unit_table_version: value.unit_table_version ?? null,
  });
}

export function count(
  inputs: readonly VisualElement[],
  lower: Decimal,
  upper: Decimal,
): DerivedValue {
  if (inputs.length === 0) {
    return fail("something_to_measure", "a count with no elements counted has no chain");
  }
  return derivedValue({
    function: "count",
    version: DERIVED_VALUE_VERSION,
    inputs: inputs.map((element) => element.element_id),
    value: String(inputs.length),
    unit: null,
    bin_lower: plain(lower),
    bin_upper: plain(upper),
  });
}

export function sumOf(inputs: readonly VisualElement[]): DerivedValue {
  if (inputs.length < 2) {
    return fail("two_inputs_at_least", "a total of one element is that element");
  }
  const units = new Set(inputs.map((element) => element.unit));
  if (units.size !== 1) {
    const stated = [...units].map((unit) => unit ?? "(no unit)").sort();
    return fail("one_unit_across_inputs", `a total needs one unit and these state ${JSON.stringify(stated)}`);
  }
  const total = inputs.reduce((result, element) => {
    quantity(element);
    return add(result, rational(element.value!));
  }, rational("0"));
  return derivedValue({
    function: "sum",
    version: DERIVED_VALUE_VERSION,
    inputs: inputs.map((element) => element.element_id),
    value: exactDecimal(total),
    unit: inputs[0]!.unit,
    bin_lower: null,
    bin_upper: null,
  });
}

export function shareOfDeclaredWhole(
  part: VisualElement,
  whole: VisualElement,
  requireSameMeasure = true,
): DerivedValue {
  if (part.element_id === whole.element_id) {
    return fail("two_inputs_at_least", "a declared whole is separate from each part");
  }
  if (
    requireSameMeasure &&
    (whole.measure_canonical === null || part.measure_canonical !== whole.measure_canonical)
  ) {
    return fail(
      "measure_canonical_matches",
      "a part and its declared whole state the same canonical measure",
    );
  }
  if (part.unit !== whole.unit) {
    const stated = [part.unit ?? "(no unit)", whole.unit ?? "(no unit)"].sort();
    return fail("one_unit_across_inputs", `a share needs one unit and these state ${JSON.stringify(stated)}`);
  }
  const partValue = quantity(part);
  if (partValue.lt(0)) {
    return fail("part_is_nonnegative", "a part of a whole cannot be negative");
  }
  const wholeValue = quantity(whole);
  if (wholeValue.lte(0)) {
    return fail("whole_is_not_nothing", "a whole of nothing has no parts to take a share of");
  }
  const share = new ExactDecimal(partValue.toString())
    .dividedBy(new ExactDecimal(wholeValue.toString()))
    .times(HUNDRED);
  return derivedValue({
    function: "share_of_declared_whole",
    version: DERIVED_VALUE_VERSION,
    inputs: [part.element_id, whole.element_id],
    value: plain(share),
    unit: "%",
    bin_lower: null,
    bin_upper: null,
  });
}

export function convertElement(element: VisualElement, target: string): DerivedValue {
  const source = element.unit;
  if (source === null) {
    return fail(
      "element_states_a_unit",
      `${element.element_id} states no unit, so there is nothing to move`,
    );
  }
  if (!commensurable(source, target)) {
    return fail("units_commensurable", `${source} and ${target} do not measure the same thing`);
  }
  if (source === target) {
    return fail("target_is_a_different_unit", `${source} and ${target} are one unit, and moving it moves nothing`);
  }
  return derivedValue({
    function: "convert",
    version: DERIVED_VALUE_VERSION,
    inputs: [element.element_id],
    value: moveQuantity(element, source, target),
    unit: target,
    source_unit: source,
    unit_table_version: UNIT_TABLE_VERSION,
    bin_lower: null,
    bin_upper: null,
  });
}

export function negativeMagnitude(
  element: VisualElement,
  target: string | null = null,
): DerivedValue {
  let value = quantity(element);
  const moving = target !== null && target !== element.unit;
  if (moving) {
    if (element.unit === null || !commensurable(element.unit, target)) {
      return fail("units_commensurable", "negative magnitude needs compatible units");
    }
    const moved = moveQuantity(element, element.unit, target);
    value = new ExactDecimal(moved);
  }
  const signed = value.abs().negated();
  return derivedValue({
    function: "negative_magnitude",
    version: NEGATIVE_MAGNITUDE_VERSION,
    inputs: [element.element_id],
    value: signed.isZero() ? "-0" : plain(signed),
    unit: moving ? target : element.unit,
    source_unit: moving ? element.unit : null,
    unit_table_version: moving ? UNIT_TABLE_VERSION : null,
    bin_lower: null,
    bin_upper: null,
  });
}

export function histogramUnitAndVersion(
  elements: readonly VisualElement[],
): readonly [string | null, string | null] {
  if (elements.length === 0) {
    return fail("something_to_measure", "a histogram with no values has no unit");
  }
  for (const element of elements.slice(1)) {
    if (!commensurable(elements[0]!.unit, element.unit)) {
      return fail(
        "units_commensurable",
        "the bins channel does not measure one thing, which units_convertible refuses",
      );
    }
  }
  const units = new Set(elements.map((element) => element.unit));
  const target = chooseTargetUnit(elements);
  return [target ?? elements[0]!.unit, units.size > 1 ? UNIT_TABLE_VERSION : null];
}

export function binEdges(values: readonly Decimal[], bins: number): Decimal[] {
  if (bins < 2) {
    return fail("bins_are_a_distribution", `${bins} bins is not a distribution`);
  }
  if (values.length === 0) {
    return fail("something_to_measure", "a histogram of nothing has no range to bin");
  }
  let low = values[0]!;
  let high = values[0]!;
  for (const value of values.slice(1)) {
    if (value.lt(low)) low = value;
    if (value.gt(high)) high = value;
  }
  if (low.eq(high)) {
    return fail("values_have_spread", "these values have no spread, so there is no distribution to draw");
  }
  const width = new ExactDecimal(
    new ExactDecimal(high.toString()).minus(low.toString()).toString(),
  ).dividedBy(bins);
  return [
    ...Array.from({ length: bins }, (_, step) =>
      new ExactDecimal(low.toString()).plus(width.times(step)),
    ),
    high,
  ];
}

function histogramValues(elements: readonly VisualElement[], target: string | null): Decimal[] {
  return elements.map((element) => {
    const original = quantity(element);
    if (target === null || element.unit === target) return original;
    if (element.unit === null) {
      return fail("units_commensurable", "the bins channel mixes a unitless value with measured quantities");
    }
    return new ExactDecimal(moveQuantity(element, element.unit, target));
  });
}

function histogramBars(
  elements: readonly VisualElement[],
  bins: number,
): DisplayedValue[] {
  const [target] = histogramUnitAndVersion(elements);
  const values = histogramValues(elements, target);
  const edges = binEdges(values, bins);
  const drawn: DisplayedValue[] = [];
  for (let step = 0; step < bins; step += 1) {
    const lower = edges[step]!;
    const upper = edges[step + 1]!;
    const last = step === bins - 1;
    const inside = elements.filter((_, index) => {
      const value = values[index]!;
      return value.gte(lower) && (last ? value.lte(upper) : value.lt(upper));
    });
    if (inside.length === 0) {
      const short = elements.length < bins;
      const check = short ? "enough_values_for_bins" : "values_have_spread";
      const reason = short
        ? `${elements.length} values cannot fill ${bins} bins`
        : `these ${elements.length} values crowd into fewer than ${bins} bins`;
      return fail(
        check,
        `nothing falls between ${plain(lower)} and ${plain(upper)}: ${reason}`,
      );
    }
    drawn.push({
      role: "bins",
      element_id: null,
      derived: count(inside, lower, upper),
      model_text: null,
    });
  }
  return drawn;
}

function valueChannel(
  role: VisualRole,
  elements: readonly VisualElement[],
  negativeIds: ReadonlySet<string>,
): DisplayedValue[] {
  for (const element of elements.slice(1)) {
    if (!commensurable(elements[0]!.unit, element.unit)) {
      return fail(
        "units_commensurable",
        `the ${role} channel does not measure one thing, which units_convertible refuses`,
      );
    }
  }
  const target = chooseTargetUnit(elements);
  const targetScale = target === null ? null : UNIT_DIMENSIONS[target]![1];
  return elements.map((element) => {
    const moving =
      target !== null &&
      element.unit !== null &&
      UNIT_DIMENSIONS[element.unit]![1] !== targetScale;
    if (negativeIds.has(element.element_id)) {
      return {
        role,
        element_id: null,
        derived: negativeMagnitude(element, moving ? target : null),
        model_text: null,
      };
    }
    if (moving && target !== null) {
      return {
        role,
        element_id: null,
        derived: convertElement(element, target),
        model_text: null,
      };
    }
    return { role, element_id: element.element_id, derived: null, model_text: null };
  });
}

function elementValue(elements: readonly VisualElement[], cited: string): VisualElement {
  const found = elements.find((element) => element.element_id === cited);
  if (found === undefined) {
    return fail("element_exists", `${cited} is not in the element table, so nothing draws it`);
  }
  return found;
}

function resolveValues(
  plan: VisualPlan,
  table: VisualElementTable,
  visuals: VisualsConfig,
): DisplayedValue[] {
  const known = new Map(table.elements.map((element) => [element.element_id, element]));
  const missing = plan.element_ids.find((cited) => !known.has(cited));
  if (missing !== undefined) {
    return fail("element_exists", `${missing} is not in the element table, so nothing draws it`);
  }
  if (plan.type === null || !TYPE_RULES.has(plan.type)) {
    return fail(
      "type_has_role_rule",
      `${plan.type ?? "(no type)"} has no role rule, so this build cannot say what it displays`,
    );
  }

  const elements = table.elements;
  const filled = new Map<VisualRole, VisualElement[]>();
  for (const role of VISUAL_ROLES) {
    const ids = plan.encodings[role];
    if (ids.length > 0) filled.set(role, ids.map((id) => elementValue(elements, id)));
  }

  const negativeIds = new Set(plan.negative_magnitude_element_ids);
  const measuredIds = new Set(
    [...filled.entries()]
      .filter(([role]) => VALUE_ROLE_SET.has(role))
      .flatMap(([, values]) => values.map((value) => value.element_id)),
  );
  if ([...negativeIds].some((id) => !measuredIds.has(id))) {
    return fail("interpretation_is_drawable", "a selected negative magnitude must fill a measured channel");
  }
  if ((plan.type === "pie" || plan.type === "histogram") && negativeIds.size > 0) {
    if (plan.type === "pie" && [...negativeIds].some((id) => !quantity(elementValue(elements, id)).isZero())) {
      return fail("part_is_nonnegative", "a pie cannot draw negative magnitudes");
    }
    return fail(
      "interpretation_is_drawable",
      "an aggregate cannot retain a single-reading negative-magnitude chain",
    );
  }

  const drawn: DisplayedValue[] = [];
  for (const role of VISUAL_ROLES) {
    const selected = filled.get(role);
    if (selected === undefined) continue;

    if (plan.type === "pie" && role === "quantity") {
      const wholeId = plan.declared_whole_element_id ?? null;
      if (wholeId === null || !known.has(wholeId)) {
        return fail("element_exists", "a pie needs its declared whole in the article's element table");
      }
      const whole = known.get(wholeId)!;
      for (const element of selected) {
        drawn.push({
          role: "quantity",
          element_id: null,
          derived: shareOfDeclaredWhole(element, whole, plan.presentation == null),
          model_text: null,
        });
      }
    } else if (plan.type === "histogram" && role === "bins") {
      drawn.push(...histogramBars(selected, visuals.histogram_bins));
    } else if (VALUE_ROLE_SET.has(role)) {
      const channel = valueChannel(role, selected, negativeIds);
      if (
        plan.type === "bubble" &&
        role === "size" &&
        channel.some((value, index) => {
          const number = value.derived?.value ?? quantity(selected[index]!).toString();
          return new Decimal(number).lte(0);
        })
      ) {
        return fail("size_is_positive", "a bubble size measure must be positive");
      }
      if (
        plan.type === "stacked_bar" &&
        role === "quantity" &&
        channel.some((value, index) => {
          const number = value.derived?.value ?? quantity(selected[index]!).toString();
          return new Decimal(number).lt(0);
        })
      ) {
        return fail("part_is_nonnegative", "a stacked part cannot be negative");
      }
      drawn.push(...channel);
    } else {
      drawn.push(
        ...selected.map((element) => ({
          role,
          element_id: element.element_id,
          derived: null,
          model_text: null,
        })),
      );
    }
  }

  drawn.push(
    ...[...plan.labels, ...plan.annotations].map((cited) => ({
      role: null,
      element_id: cited,
      derived: null,
      model_text: null,
    })),
  );
  return drawn;
}

export function resolveDisplayedValues(
  plan: VisualPlan,
  table: VisualElementTable,
  visuals: VisualsConfig,
): Resolution {
  if (plan.decision === "none") return { values: [], refusal: null };
  try {
    return { values: resolveValues(plan, table, visuals), refusal: null };
  } catch (error) {
    if (error instanceof DerivedValueError) {
      return { values: [], refusal: { check: error.check, detail: error.detail } };
    }
    throw error;
  }
}
