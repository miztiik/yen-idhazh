/** Deterministic checks that refuse a visual without changing its chart meaning. */
import type { VisualsConfig } from "./declare-visual-config";
import type {
  VisualElement,
  VisualElementTable,
} from "./declare-visual-elements";
import {
  VISUAL_ROLES,
  type VisualPlan,
  type VisualRole,
  type VisualType,
} from "./declare-visual-plan";
import {
  PLAN_VOCABULARY_VERSION,
  ROLE_KINDS,
  TYPE_RULES,
  UNIT_DIMENSIONS,
  VALUE_ROLES,
  commensurable,
} from "./declare-visual-vocabulary";
import { readVisualElementValue } from "./read-visual-element";

export const VALIDATOR_CHECKS = [
  "element_exists",
  "semantically_compatible",
  "units_convertible",
  "roles_valid_for_type",
  "stacked_bar_exhaustive",
  "pie_exhaustive",
  "enough_data",
  "no_duplicate_in_role",
  "no_invented_values",
  "numerals_matched",
  "plan_version_current",
] as const;

export type ValidatorCheck = (typeof VALIDATOR_CHECKS)[number];

export interface VisualPlanRejection {
  check: ValidatorCheck;
  detail: string;
}

type ChannelMap<T> = Partial<Record<VisualRole, T[]>>;
type Fraction = { numerator: bigint; denominator: bigint };
const VALUE_ROLE_SET: ReadonlySet<string> = new Set(VALUE_ROLES);

function reject(check: ValidatorCheck, detail: string): VisualPlanRejection {
  return { check, detail };
}

function orderedRoles<T>(channels: ChannelMap<T>): [VisualRole, T[]][] {
  return Object.entries(channels)
    .filter((entry): entry is [VisualRole, T[]] => entry[1] !== undefined)
    .sort(([one], [other]) => (one < other ? -1 : one > other ? 1 : 0));
}

function semanticCheck(
  drawn: ChannelMap<VisualElement>,
  plan: VisualPlan,
): VisualPlanRejection | null {
  for (const [role, elements] of orderedRoles(drawn)) {
    const allowed = ROLE_KINDS[role];
    for (const element of elements) {
      if (
        plan.type === "stacked_bar" &&
        role === "category" &&
        element.element_id === plan.declared_whole_element_id &&
        element.kind === "quantity"
      ) {
        continue;
      }
      if (!allowed.includes(element.kind)) {
        return reject(
          "semantically_compatible",
          `${element.element_id} is a ${element.kind} in the ${role} channel, which takes ${[...allowed].sort().join(", ")}`,
        );
      }
    }
  }
  return null;
}

function escapeAscii(text: string): string {
  return Array.from(text, character => {
    const code = character.codePointAt(0)!;
    if (code <= 0x7f) return character;
    return code <= 0xff
      ? `\\x${code.toString(16).padStart(2, "0")}`
      : code <= 0xffff
      ? `\\u${code.toString(16).padStart(4, "0")}`
      : `\\U${code.toString(16).padStart(8, "0")}`;
  }).join("");
}

function unitsCheck(drawn: ChannelMap<VisualElement>): VisualPlanRejection | null {
  for (const [role, elements] of orderedRoles(drawn)) {
    if (!VALUE_ROLE_SET.has(role) || elements.length === 0) continue;
    const base = elements[0]!;
    for (const element of elements.slice(1)) {
      if (!commensurable(base.unit, element.unit)) {
        return reject(
          "units_convertible",
          `the ${role} channel measures ${escapeAscii(base.unit ?? "(no unit)")} in ${base.element_id} and ${escapeAscii(element.unit ?? "(no unit)")} in ${element.element_id}, which do not convert`,
        );
      }
    }
  }
  return null;
}

function rolesCheck(
  visualType: VisualType,
  channels: ChannelMap<string>,
  elementsByRole: ChannelMap<VisualElement>,
  modelLabels: ChannelMap<string>,
): VisualPlanRejection | null {
  const rules = TYPE_RULES.get(visualType);
  if (rules === undefined) {
    return reject(
      "roles_valid_for_type",
      `${visualType} has no role rule in vocabulary ${PLAN_VOCABULARY_VERSION} yet`,
    );
  }
  const drawn = new Set(Object.keys(channels) as VisualRole[]);
  const missing = rules.required.filter(role => !drawn.has(role)).sort();
  if (missing.length > 0) {
    return reject(
      "roles_valid_for_type",
      `a ${visualType} draws its ${missing[0]!} channel and this plan left it empty`,
    );
  }
  const allowed = new Set([...rules.required, ...rules.optional]);
  const extra = [...drawn].filter(role => !allowed.has(role)).sort();
  if (extra.length > 0) {
    return reject("roles_valid_for_type", `a ${visualType} has no ${extra[0]!} channel`);
  }

  if (visualType === "line") {
    const times = elementsByRole.time ?? [];
    const quantities = elementsByRole.quantity ?? [];
    const series =
      modelLabels.series?.length
        ? modelLabels.series
        : (elementsByRole.series ?? []).map(element => element.span_excerpt);
    if (times.length !== quantities.length || (series.length > 0 && series.length !== quantities.length)) {
      return reject(
        "roles_valid_for_type",
        "a line pairs one date and optional series label with each quantity",
      );
    }
    if (times.some(element => element.value === null)) {
      return reject("roles_valid_for_type", "a line time has no contract-validated date or year");
    }
    const precisions = new Set(times.map(element => element.value!.length));
    if (precisions.size > 1) {
      return reject("roles_valid_for_type", "a line cannot mix year and day precision");
    }
    const datesBySeries = new Map<string, Set<string>>();
    const countsBySeries = new Map<string, number>();
    for (let index = 0; index < times.length; index += 1) {
      const label = series.length > 0 ? series[index]! : "";
      const date = times[index]!.value!;
      const dates = datesBySeries.get(label) ?? new Set<string>();
      if (dates.has(date)) {
        return reject("roles_valid_for_type", "a line has two readings for one series and date");
      }
      dates.add(date);
      datesBySeries.set(label, dates);
      countsBySeries.set(label, (countsBySeries.get(label) ?? 0) + 1);
    }
    if ([...countsBySeries.values()].some(count => count < 2)) {
      return reject("roles_valid_for_type", "each line series needs at least two dates");
    }
  }

  if (visualType === "stacked_bar") {
    const categories = channels.category ?? [];
    const quantities = elementsByRole.quantity ?? [];
    const series = channels.series ?? [];
    if (categories.length !== 1 || series.length !== quantities.length) {
      return reject(
        "roles_valid_for_type",
        "a stacked bar has one declared whole and one series label per part",
      );
    }
  }

  if (visualType === "pie") {
    const categories =
      modelLabels.category ??
      (elementsByRole.category ?? []).map(element => element.span_excerpt);
    const quantities = elementsByRole.quantity ?? [];
    if (categories.length !== quantities.length) {
      return reject("roles_valid_for_type", "a pie pairs one category with each part quantity");
    }
    const names = categories.map(label => pythonCasefold(label.trim()));
    if (new Set(names).size !== names.length) {
      return reject("roles_valid_for_type", "pie category names remain distinct after sanitizing");
    }
  }
  return null;
}

const CASEFOLD_OVERRIDES = new Map(
  `b5:3bc;df:73,73;149:2bc,6e;17f:73;1f0:6a,30c;345:3b9;390:3b9,308,301;3b0:3c5,308,301;3c2:3c3;3d0:3b2;3d1:3b8;3d5:3c6;3d6:3c0;3f0:3ba;3f1:3c1;3f5:3b5;587:565,582;
  13a0:13a0;13a1:13a1;13a2:13a2;13a3:13a3;13a4:13a4;13a5:13a5;13a6:13a6;13a7:13a7;13a8:13a8;13a9:13a9;13aa:13aa;13ab:13ab;13ac:13ac;13ad:13ad;13ae:13ae;13af:13af;13b0:13b0;13b1:13b1;13b2:13b2;13b3:13b3;13b4:13b4;13b5:13b5;13b6:13b6;13b7:13b7;13b8:13b8;13b9:13b9;13ba:13ba;13bb:13bb;13bc:13bc;13bd:13bd;13be:13be;13bf:13bf;13c0:13c0;13c1:13c1;13c2:13c2;13c3:13c3;13c4:13c4;13c5:13c5;13c6:13c6;13c7:13c7;13c8:13c8;13c9:13c9;13ca:13ca;13cb:13cb;13cc:13cc;13cd:13cd;13ce:13ce;13cf:13cf;13d0:13d0;13d1:13d1;13d2:13d2;13d3:13d3;13d4:13d4;13d5:13d5;13d6:13d6;13d7:13d7;13d8:13d8;13d9:13d9;13da:13da;13db:13db;13dc:13dc;13dd:13dd;13de:13de;13df:13df;13e0:13e0;13e1:13e1;13e2:13e2;13e3:13e3;13e4:13e4;13e5:13e5;13e6:13e6;13e7:13e7;13e8:13e8;13e9:13e9;13ea:13ea;13eb:13eb;13ec:13ec;13ed:13ed;13ee:13ee;13ef:13ef;13f0:13f0;13f1:13f1;13f2:13f2;13f3:13f3;13f4:13f4;13f5:13f5;13f8:13f0;13f9:13f1;13fa:13f2;13fb:13f3;13fc:13f4;13fd:13f5;
  1c80:432;1c81:434;1c82:43e;1c83:441;1c84:442;1c85:442;1c86:44a;1c87:463;1c88:a64b;1e96:68,331;1e97:74,308;1e98:77,30a;1e99:79,30a;1e9a:61,2be;1e9b:1e61;1e9e:73,73;1f50:3c5,313;1f52:3c5,313,300;1f54:3c5,313,301;1f56:3c5,313,342;
  1f80:1f00,3b9;1f81:1f01,3b9;1f82:1f02,3b9;1f83:1f03,3b9;1f84:1f04,3b9;1f85:1f05,3b9;1f86:1f06,3b9;1f87:1f07,3b9;1f88:1f00,3b9;1f89:1f01,3b9;1f8a:1f02,3b9;1f8b:1f03,3b9;1f8c:1f04,3b9;1f8d:1f05,3b9;1f8e:1f06,3b9;1f8f:1f07,3b9;1f90:1f20,3b9;1f91:1f21,3b9;1f92:1f22,3b9;1f93:1f23,3b9;1f94:1f24,3b9;1f95:1f25,3b9;1f96:1f26,3b9;1f97:1f27,3b9;1f98:1f20,3b9;1f99:1f21,3b9;1f9a:1f22,3b9;1f9b:1f23,3b9;1f9c:1f24,3b9;1f9d:1f25,3b9;1f9e:1f26,3b9;1f9f:1f27,3b9;
  1fa0:1f60,3b9;1fa1:1f61,3b9;1fa2:1f62,3b9;1fa3:1f63,3b9;1fa4:1f64,3b9;1fa5:1f65,3b9;1fa6:1f66,3b9;1fa7:1f67,3b9;1fa8:1f60,3b9;1fa9:1f61,3b9;1faa:1f62,3b9;1fab:1f63,3b9;1fac:1f64,3b9;1fad:1f65,3b9;1fae:1f66,3b9;1faf:1f67,3b9;1fb2:1f70,3b9;1fb3:3b1,3b9;1fb4:3ac,3b9;1fb6:3b1,342;1fb7:3b1,342,3b9;1fbc:3b1,3b9;1fbe:3b9;1fc2:1f74,3b9;1fc3:3b7,3b9;1fc4:3ae,3b9;1fc6:3b7,342;1fc7:3b7,342,3b9;1fcc:3b7,3b9;1fd2:3b9,308,300;1fd3:3b9,308,301;1fd6:3b9,342;1fd7:3b9,308,342;1fe2:3c5,308,300;1fe3:3c5,308,301;1fe4:3c1,313;1fe6:3c5,342;1fe7:3c5,308,342;1ff2:1f7c,3b9;1ff3:3c9,3b9;1ff4:3ce,3b9;1ff6:3c9,342;1ff7:3c9,342,3b9;1ffc:3c9,3b9;
  ab70:13a0;ab71:13a1;ab72:13a2;ab73:13a3;ab74:13a4;ab75:13a5;ab76:13a6;ab77:13a7;ab78:13a8;ab79:13a9;ab7a:13aa;ab7b:13ab;ab7c:13ac;ab7d:13ad;ab7e:13ae;ab7f:13af;ab80:13b0;ab81:13b1;ab82:13b2;ab83:13b3;ab84:13b4;ab85:13b5;ab86:13b6;ab87:13b7;ab88:13b8;ab89:13b9;ab8a:13ba;ab8b:13bb;ab8c:13bc;ab8d:13bd;ab8e:13be;ab8f:13bf;ab90:13c0;ab91:13c1;ab92:13c2;ab93:13c3;ab94:13c4;ab95:13c5;ab96:13c6;ab97:13c7;ab98:13c8;ab99:13c9;ab9a:13ca;ab9b:13cb;ab9c:13cc;ab9d:13cd;ab9e:13ce;ab9f:13cf;aba0:13d0;aba1:13d1;aba2:13d2;aba3:13d3;aba4:13d4;aba5:13d5;aba6:13d6;aba7:13d7;aba8:13d8;aba9:13d9;abaa:13da;abab:13db;abac:13dc;abad:13dd;abae:13de;abaf:13df;abb0:13e0;abb1:13e1;abb2:13e2;abb3:13e3;abb4:13e4;abb5:13e5;abb6:13e6;abb7:13e7;abb8:13e8;abb9:13e9;abba:13ea;abbb:13eb;abbc:13ec;abbd:13ed;abbe:13ee;abbf:13ef;
  fb00:66,66;fb01:66,69;fb02:66,6c;fb03:66,66,69;fb04:66,66,6c;fb05:73,74;fb06:73,74;fb13:574,576;fb14:574,565;fb15:574,56b;fb16:57e,576;fb17:574,56d`
    .split(";")
    .map(entry => {
      const [source, destination] = entry.trim().split(":");
      const key = String.fromCodePoint(Number.parseInt(source!, 16));
      const folded = destination!
        .split(",")
        .map(codePoint => String.fromCodePoint(Number.parseInt(codePoint, 16)))
        .join("");
      return [key, folded];
    }),
);

function pythonCasefold(value: string): string {
  return Array.from(
    value,
    character => CASEFOLD_OVERRIDES.get(character) ?? character.toLowerCase(),
  ).join("");
}

function decimalFraction(value: string): Fraction {
  const match = /^(-?)([0-9]+)(?:\.([0-9]+))?$/.exec(value);
  if (match === null) throw new Error("validated decimal value could not be parsed");
  const decimals = match[3] ?? "";
  const denominator = 10n ** BigInt(decimals.length);
  const sign = match[1] === "-" ? -1n : 1n;
  return {
    numerator: sign * BigInt(`${match[2]}${decimals}`),
    denominator,
  };
}

function addFractions(one: Fraction, other: Fraction): Fraction {
  return {
    numerator: one.numerator * other.denominator + other.numerator * one.denominator,
    denominator: one.denominator * other.denominator,
  };
}

function equalFractions(one: Fraction, other: Fraction): boolean {
  return one.numerator * other.denominator === other.numerator * one.denominator;
}

function multiplyFractions(one: Fraction, other: Fraction): Fraction {
  return {
    numerator: one.numerator * other.numerator,
    denominator: one.denominator * other.denominator,
  };
}

function divideFractions(one: Fraction, other: Fraction): Fraction {
  return {
    numerator: one.numerator * other.denominator,
    denominator: one.denominator * other.numerator,
  };
}

const ZERO: Fraction = { numerator: 0n, denominator: 1n };

function compositionCheck(
  plan: VisualPlan,
  drawn: ChannelMap<VisualElement>,
  known: ReadonlyMap<string, VisualElement>,
  wholeIsRowLabel: boolean,
  requireSameMeasureAndUnit: boolean,
  check: "stacked_bar_exhaustive" | "pie_exhaustive",
): VisualPlanRejection | null {
  if (plan.type !== (check === "stacked_bar_exhaustive" ? "stacked_bar" : "pie")) return null;
  const wholeId = plan.declared_whole_element_id;
  if (wholeId === null) return reject(check, "the composition has no independently declared whole");
  const whole = known.get(wholeId);
  if (whole === undefined || whole.kind !== "quantity" || whole.value === null) {
    return reject(check, `${wholeId} is not a source-declared quantity for the whole`);
  }
  const wholeValue = whole.value;
  const validWhole = whole;
  if (wholeIsRowLabel && plan.presentation === null) {
    const categories = drawn.category ?? [];
    if (categories.length !== 1 || categories[0]!.element_id !== wholeId) {
      return reject(check, "the single stacked row must be labelled by its declared whole");
    }
  }
  const parts = drawn.quantity ?? [];
  if (parts.some(part => part.element_id === wholeId)) {
    return reject(check, "the declared whole must be separate from every part quantity");
  }
  if (decimalFraction(wholeValue).numerator <= 0n) {
    return reject(check, `${wholeId} does not state a positive whole`);
  }
  const requireMeasure = requireSameMeasureAndUnit && plan.presentation === null;
  if (requireMeasure && whole.measure_canonical === null) {
    return reject(check, `${wholeId} has no canonical measure`);
  }
  let total = ZERO;
  for (const part of parts) {
    if (part.value === null || decimalFraction(part.value).numerator < 0n) {
      return reject(check, `${part.element_id} is not a non-negative part quantity`);
    }
    if (requireSameMeasureAndUnit) {
      if (requireMeasure && part.measure_canonical !== validWhole.measure_canonical) {
        return reject(
          check,
          `${part.element_id} and ${wholeId} do not state the same canonical measure`,
        );
      }
      if (part.unit !== validWhole.unit) {
        return reject(check, `${part.element_id} and ${wholeId} do not state the same unit`);
      }
      total = addFractions(total, decimalFraction(part.value));
      continue;
    }
    if (!commensurable(part.unit, validWhole.unit)) {
      return reject(check, `${part.element_id} and ${wholeId} do not measure the same thing`);
    }
    const partValue = decimalFraction(part.value);
    if (part.unit === validWhole.unit) {
      total = addFractions(total, partValue);
      continue;
    }
    const partDimension = part.unit === null ? undefined : UNIT_DIMENSIONS[part.unit];
    const wholeDimension = validWhole.unit === null ? undefined : UNIT_DIMENSIONS[validWhole.unit];
    if (partDimension === undefined || wholeDimension === undefined) {
      return reject(check, `${part.element_id} cannot be converted exactly to ${wholeId}'s unit`);
    }
    const converted = multiplyFractions(
      partValue,
      divideFractions(decimalFraction(partDimension[1]), decimalFraction(wholeDimension[1])),
    );
    total = addFractions(total, converted);
  }
  if (!equalFractions(total, decimalFraction(wholeValue))) {
    return reject(check, `${wholeId} does not equal the exact sum of its part quantities`);
  }
  return null;
}

function enoughDataCheck(
  visualType: VisualType,
  channels: ChannelMap<string>,
  visuals: VisualsConfig,
): VisualPlanRejection | null {
  const rules = TYPE_RULES.get(visualType);
  if (rules === undefined || channels[rules.marks] === undefined) return null;
  const count = channels[rules.marks]!.length;
  if (visualType === "histogram") {
    return count < visuals.histogram_bins
      ? reject(
          "enough_data",
          `${count} values in the ${rules.marks} channel, against the ${visuals.histogram_bins} bins they have to fill`,
        )
      : null;
  }
  if (count < visuals.min_chart_points) {
    return reject(
      "enough_data",
      `${count} marks in the ${rules.marks} channel, against a floor of ${visuals.min_chart_points}`,
    );
  }
  const ceiling = visualType === "pie" ? visuals.max_pie_parts : visuals.max_chart_points;
  if (count > ceiling) {
    return reject(
      "enough_data",
      `${count} marks in the ${rules.marks} channel, against a ceiling of ${ceiling}`,
    );
  }
  return null;
}

function noDuplicateCheck(
  filled: ChannelMap<string>,
  visualType: VisualType | null,
  usesModelLabels: boolean,
): VisualPlanRejection | null {
  for (const [role, ids] of orderedRoles(filled)) {
    if (
      visualType === "line" &&
      (role === "series" || (usesModelLabels && role === "time"))
    ) {
      continue;
    }
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) {
        return reject("no_duplicate_in_role", `${id} fills the ${role} channel more than once`);
      }
      seen.add(id);
    }
  }
  return null;
}

function noInventedValuesCheck(cited: readonly VisualElement[]): VisualPlanRejection | null {
  for (const element of cited) {
    const read = readVisualElementValue(element.kind, element.span_excerpt);
    if (read !== element.value) {
      return reject(
        "no_invented_values",
        `${element.element_id} states ${element.value} and its own characters read as ${read}`,
      );
    }
  }
  return null;
}

const NUMERAL = /\d[\d,]*(?:\.\d+)?/g;

function canonicalDecimal(value: string): { key: string; display: string } {
  const noCommas = value.replaceAll(",", "");
  const pieces = noCommas.split(".");
  const whole = pieces[0] ?? "0";
  const fraction = pieces[1] ?? "";
  const normalizedWhole = whole.replace(/^0+(?=\d)/, "");
  const normalizedFraction = fraction.replace(/0+$/, "");
  const key = normalizedFraction ? `${normalizedWhole}.${normalizedFraction}` : normalizedWhole;
  const display = fraction.length > 0
    ? `${normalizedWhole}.${fraction}`
    : normalizedWhole;
  return { key, display };
}

function numerals(value: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of value.matchAll(NUMERAL)) {
    const canonical = canonicalDecimal(match[0]!);
    if (!found.has(canonical.key)) found.set(canonical.key, canonical.display);
  }
  return found;
}

function numeralsCheck(
  plan: VisualPlan,
  cited: readonly VisualElement[],
): VisualPlanRejection | null {
  const allowed = new Set<string>();
  for (const element of cited) {
    for (const number of numerals(element.value ?? "").keys()) allowed.add(number);
    for (const number of numerals(element.span_excerpt).keys()) allowed.add(number);
  }
  for (const [field, prose] of [
    ["title", plan.title],
    ["caption", plan.caption],
    ["why", plan.why],
  ] as const) {
    if (prose === null) continue;
    const unmatched = [...numerals(prose)]
      .filter(([key]) => !allowed.has(key))
      .map(([, display]) => display)
      .sort((one, other) => {
        const left = decimalFraction(one);
        const right = decimalFraction(other);
        const delta = left.numerator * right.denominator - right.numerator * left.denominator;
        return delta < 0n ? -1 : delta > 0n ? 1 : 0;
      });
    if (unmatched.length > 0) {
      const more = unmatched.length > 1 ? ` and ${unmatched.length - 1} more` : "";
      return reject(
        "numerals_matched",
        `${field} states ${unmatched[0]!}${more}, which no cited element does`,
      );
    }
  }
  return null;
}

function planVersionCheck(plan: VisualPlan): VisualPlanRejection | null {
  if (plan.plan_version === PLAN_VOCABULARY_VERSION) return null;
  const where = plan.plan_version < PLAN_VOCABULARY_VERSION ? "behind" : "ahead of";
  const fix =
    where === "behind" ? "re-plan the item" : "this build cannot read what it meant";
  return reject(
    "plan_version_current",
    `planned against ${plan.plan_version}, which is ${where} this build's vocabulary of ${PLAN_VOCABULARY_VERSION} - ${fix}`,
  );
}

function relationshipRefusal(
  plan: VisualPlan,
  channels: ChannelMap<VisualElement>,
): string | null {
  const visualType = plan.type!;
  const name = visualType ?? "relationship visual";
  if (plan.purpose !== "relationship") return `a ${name} requires relationship purpose`;
  const entities = channels.entity ?? [];
  const horizontal = channels.quantity_x ?? [];
  const vertical = channels.quantity ?? [];
  const sizes = channels.size ?? [];
  const series = channels.series ?? [];
  const count = plan.presentation !== null ? plan.presentation.entity.length : entities.length;
  const seriesCount = plan.presentation !== null ? plan.presentation.series.length : series.length;
  if (count === 0 || count !== horizontal.length || count !== vertical.length) {
    return `a ${name} needs one entity and both positions for every point`;
  }
  if (visualType === "bubble" && sizes.length !== count) {
    return "a bubble needs one size measure for every point";
  }
  if (seriesCount > 0 && seriesCount !== count) {
    return `a ${name} needs one series label for every point`;
  }
  if (sizes.some(size => size.value === null || decimalFraction(size.value).numerator <= 0n)) {
    return "a bubble size measure must be positive";
  }
  if (plan.presentation !== null) {
    if (new Set(plan.presentation.entity).size !== count) {
      return `a ${name} needs distinct point labels`;
    }
    const readings = [...horizontal, ...vertical, ...sizes];
    if (new Set(readings.map(reading => reading.element_id)).size !== readings.length) {
      return `a ${name} needs separate source readings across channels`;
    }
    return null;
  }
  const names = entities.map(element => element.entity);
  if (entities.some(element => element.kind !== "entity" && element.kind !== "place")) {
    return `a ${name} point needs a source entity or place element`;
  }
  if (names.some(entity => entity === null) || new Set(names).size !== names.length) {
    return `a ${name} needs distinct source-labelled entities`;
  }
  for (let index = 0; index < entities.length; index += 1) {
    const entity = entities[index]!.entity;
    const measures = [horizontal[index]!, vertical[index]!];
    if (visualType === "bubble") measures.push(sizes[index]!);
    if (measures.some(measure => measure!.entity !== entity)) {
      return `${name} measures cover different entities or lack source entity links`;
    }
    if (new Set(measures.map(measure => measure!.element_id)).size !== measures.length) {
      return `a ${name} needs separate source measures for every channel`;
    }
  }
  return null;
}

function elementExistsCheck(
  plan: VisualPlan,
  known: ReadonlyMap<string, VisualElement>,
): VisualPlanRejection | null {
  const missing = plan.element_ids.filter(id => !known.has(id));
  if (missing.length === 0) return null;
  const more = missing.length > 1 ? ` and ${missing.length - 1} more` : "";
  return reject(
    "element_exists",
    `${missing[0]}${more} is not in the element table for ${plan.plan_version}`,
  );
}

function semanticallyCompatibleCheck(
  plan: VisualPlan,
  drawn: ChannelMap<VisualElement>,
): VisualPlanRejection | null {
  return semanticCheck(drawn, plan);
}

/**
 * Validate one already-parsed plan, its element table, and the active visual knobs.
 * The returned rejections preserve the persisted Python check names and order.
 */
export function validateVisualPlan(
  plan: VisualPlan,
  table: VisualElementTable,
  visuals: VisualsConfig,
): VisualPlanRejection[] {
  const rejections: VisualPlanRejection[] = [];
  if (plan.decision === "visual") {
    const known = new Map(table.elements.map(element => [element.element_id, element]));
    const filled: ChannelMap<string> = {};
    for (const role of VISUAL_ROLES) {
      const ids = plan.encodings[role];
      if (ids.length > 0) filled[role] = ids;
    }
    const drawn: ChannelMap<VisualElement> = {};
    for (const [role, ids] of Object.entries(filled) as [VisualRole, string[]][]) {
      drawn[role] = ids.flatMap(id => {
        const element = known.get(id);
        return element === undefined ? [] : [element];
      });
    }
    const modelLabels: ChannelMap<string> = {};
    if (plan.presentation !== null) {
      for (const role of ["category", "entity", "series"] as const) {
        const labels = plan.presentation[role];
        if (labels.length > 0) modelLabels[role] = labels;
      }
    }
    const channels: ChannelMap<string> = { ...filled, ...modelLabels };
    const cited = plan.element_ids.flatMap(id => {
      const element = known.get(id);
      return element === undefined ? [] : [element];
    });

    const found: (VisualPlanRejection | null)[] = [
      elementExistsCheck(plan, known),
      semanticallyCompatibleCheck(plan, drawn),
      unitsCheck(drawn),
    ];
    if (plan.type !== null) {
      let roles = rolesCheck(plan.type, channels, drawn, modelLabels);
      if (
        roles === null &&
        (plan.type === "scatter" || plan.type === "bubble")
      ) {
        const detail = relationshipRefusal(plan, drawn);
        if (detail !== null) roles = reject("roles_valid_for_type", detail);
      }
      found.push(roles);
      found.push(
        compositionCheck(plan, drawn, known, true, false, "stacked_bar_exhaustive"),
      );
      found.push(
        compositionCheck(plan, drawn, known, false, true, "pie_exhaustive"),
      );
      found.push(enoughDataCheck(plan.type, channels, visuals));
    }
    found.push(noDuplicateCheck(filled, plan.type, plan.presentation !== null));
    found.push(noInventedValuesCheck(cited));
    found.push(numeralsCheck(plan, plan.presentation !== null ? table.elements : cited));
    rejections.push(...found.filter((value): value is VisualPlanRejection => value !== null));
  }

  const version = planVersionCheck(plan);
  if (version !== null) rejections.push(version);
  return rejections;
}
