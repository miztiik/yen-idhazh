/** Which marks, roles, units, and safe type replacements the visual language allows. */
import {
  VISUAL_ROLES,
  VisualTypeSchema,
  type VisualRole,
  type VisualType,
  type VisualPurpose,
} from "./declare-visual-plan";
import type { ElementKind } from "./declare-visual-elements";

export const PLAN_VOCABULARY_VERSION = "2026-11-22";
export const UNIT_TABLE_VERSION = "2026-09-09";

export interface VisualTypeRules {
  required: readonly VisualRole[];
  optional: readonly VisualRole[];
  marks: VisualRole;
}

export const TYPE_RULES: ReadonlyMap<VisualType, VisualTypeRules> = new Map<VisualType, VisualTypeRules>([
  ["bar", { required: ["category", "quantity"], optional: ["series"], marks: "quantity" }],
  ["dot", { required: ["category", "quantity"], optional: ["series"], marks: "quantity" }],
  ["line", { required: ["time", "quantity"], optional: ["series"], marks: "quantity" }],
  ["area", { required: ["time", "quantity"], optional: ["series"], marks: "quantity" }],
  ["scatter", {
    required: ["quantity_x", "quantity", "entity"],
    optional: ["series"],
    marks: "quantity",
  }],
  ["bubble", {
    required: ["quantity_x", "quantity", "size", "entity"],
    optional: ["series"],
    marks: "quantity",
  }],
  ["slope", {
    required: ["time", "quantity"],
    optional: ["series", "entity"],
    marks: "quantity",
  }],
  ["stacked_bar", {
    required: ["category", "quantity", "series"],
    optional: [],
    marks: "quantity",
  }],
  ["pie", { required: ["category", "quantity"], optional: [], marks: "quantity" }],
  ["histogram", { required: ["bins"], optional: [], marks: "bins" }],
  ["timeline", {
    required: ["time", "event_label"],
    optional: ["entity"],
    marks: "time",
  }],
]);

export const UNRULED_TYPES: readonly VisualType[] = [
  "table",
  "flow",
  "comparison",
  "callout",
  "quotecard",
  "keyfacts",
  "whowhat",
];

export const ROLE_KINDS: Readonly<Record<VisualRole, readonly ElementKind[]>> = {
  category: ["entity", "place", "date"],
  quantity: ["quantity"],
  quantity_x: ["quantity"],
  time: ["date"],
  series: ["entity", "place", "date"],
  size: ["quantity"],
  bins: ["quantity"],
  entity: ["entity", "place"],
  event_label: ["claim", "quote", "entity"],
};

export const VALUE_ROLES = ["quantity", "quantity_x", "size", "bins"] as const satisfies readonly VisualRole[];

export interface VisualDowngradeEdge {
  target: VisualType;
  purposes: readonly VisualPurpose[];
}

export const DOWNGRADE_EDGES: ReadonlyMap<VisualType, readonly VisualDowngradeEdge[]> = new Map<VisualType, readonly VisualDowngradeEdge[]>([
  ["bubble", [{ target: "scatter", purposes: ["relationship"] }]],
  ["pie", [{ target: "stacked_bar", purposes: ["composition"] }]],
  ["comparison", [{ target: "bar", purposes: ["comparison"] }]],
]);

/** Dimension plus exact decimal scale relative to that dimension's base unit. */
export const UNIT_DIMENSIONS: Readonly<Record<string, readonly [string, string]>> = {
  w: ["power", "1"],
  watt: ["power", "1"],
  kw: ["power", "1000"],
  kilowatt: ["power", "1000"],
  mw: ["power", "1000000"],
  megawatt: ["power", "1000000"],
  gw: ["power", "1000000000"],
  gigawatt: ["power", "1000000000"],
  tw: ["power", "1000000000000"],
  terawatt: ["power", "1000000000000"],
  wh: ["energy", "1"],
  kwh: ["energy", "1000"],
  mwh: ["energy", "1000000"],
  gwh: ["energy", "1000000000"],
  twh: ["energy", "1000000000000"],
  g: ["mass", "0.001"],
  gram: ["mass", "0.001"],
  kg: ["mass", "1"],
  kilogram: ["mass", "1"],
  t: ["mass", "1000"],
  tonne: ["mass", "1000"],
  kt: ["mass", "1000000"],
  kilotonne: ["mass", "1000000"],
  mm: ["length", "0.001"],
  cm: ["length", "0.01"],
  km: ["length", "1000"],
  kilometre: ["length", "1000"],
  kilometer: ["length", "1000"],
  s: ["duration", "1"],
  second: ["duration", "1"],
  min: ["duration", "60"],
  minute: ["duration", "60"],
  hr: ["duration", "3600"],
  hour: ["duration", "3600"],
  day: ["duration", "86400"],
};

export function commensurable(one: string | null, other: string | null): boolean {
  if (one === other) return true;
  const first = one === null ? undefined : UNIT_DIMENSIONS[one];
  const second = other === null ? undefined : UNIT_DIMENSIONS[other];
  return first !== undefined && second !== undefined && first[0] === second[0];
}

const declaredTypes = new Set<VisualType>([
  ...TYPE_RULES.keys(),
  ...UNRULED_TYPES,
]);
if (
  declaredTypes.size !== VisualTypeSchema.options.length ||
  VisualTypeSchema.options.some(type => !declaredTypes.has(type))
) {
  throw new TypeError("every visual type has a role rule or is named as unruly");
}
for (const [type, rules] of TYPE_RULES) {
  if (!rules.required.includes(rules.marks)) {
    throw new TypeError(`${type} counts marks in a channel it need not fill`);
  }
  if (rules.required.some(role => rules.optional.includes(role))) {
    throw new TypeError(`${type} declares a channel both required and optional`);
  }
}
const declaredRoles = Object.keys(ROLE_KINDS).sort();
if (declaredRoles.join("\0") !== [...VISUAL_ROLES].sort().join("\0")) {
  throw new TypeError("every visual role has a kind rule");
}
for (const role of VALUE_ROLES) {
  if (ROLE_KINDS[role].length !== 1 || ROLE_KINDS[role][0] !== "quantity") {
    throw new TypeError(`${role} is drawn on a measured axis, so only a quantity fills it`);
  }
}
for (const [source, edges] of DOWNGRADE_EDGES) {
  for (const edge of edges) {
    if (edge.target === source || !TYPE_RULES.has(edge.target) || edge.purposes.length === 0) {
      throw new TypeError(`${source} has an invalid purpose-preserving replacement`);
    }
  }
}
