/** What a published visual-data file must contain for a reader to draw it. */
import { z } from "zod";
import {
  DigestItemIdSchema, SchemaVersionSchema, reject,
} from "./primitives";

export const VISUAL_DATA_VERSION = "2026-11-25";
export const VISUAL_RENDERER_VERSION = "2026-10-27T05:00";
export const OPTIONAL_EMPHASIS_VERSION = "2026-11-21";
export const MAX_IDS_PER_ROLE = 8;

const changelog = [
  { version: "2026-11-25", change: "Record selected signs.", why: "Keep sources." },
  { version: "2026-11-22", change: "Publish model labels and axis titles.", why: "Display wording can reach the reader without a fabricated source span." },
  { version: "2026-11-21", change: "Allow a chart without emphasis.", why: "Do not invent a highlight." },
  { version: "2026-10-27T05:00", change: "Record the unit used for histogram edges.", why: "A reader can redraw normalized bins from their recorded provenance." },
  { version: "2026-10-27T02:00", change: "Earlier changes are in git.", why: "Git history is the archive for older contract changes." },
];

export const VisualTypeSchema = z.enum([
  "bar", "dot", "line", "area", "scatter", "bubble", "slope", "stacked_bar",
  "pie", "histogram", "timeline", "table", "flow", "comparison", "callout",
  "quotecard", "whowhat", "keyfacts",
]);
export const EncodingRoleSchema = z.enum([
  "category", "quantity", "quantity_x", "time", "series", "size", "bins",
  "entity", "event_label",
]);
export const MAX_VISUAL_MARKS = MAX_IDS_PER_ROLE * EncodingRoleSchema.options.length;

const ElementIdSchema = z.string().regex(/^[a-z]{1,8}-[0-9]{1,6}-[0-9]{1,6}$/);
const MarkIdSchema = z.string().regex(/^m[0-9]{1,3}$/);
const DateOrYearSchema = z.string().regex(/^[0-9]{4}(?:-[0-9]{2}-[0-9]{2})?$/);
const DerivedNumberSchema = z.string().max(41).regex(/^-?[0-9]+(?:\.[0-9]+)?$/);
function boundedText(maximum: number) {
  return z.string().refine(value => {
    const length = Array.from(value).length;
    return length >= 1 && length <= maximum;
  }).meta({ minLength: 1, maxLength: maximum });
}
const DerivedUnitSchema = boundedText(32);
const UntrustedLineSchema = boundedText(500);
const PlanTitleSchema = boundedText(80);
const PlanCaptionSchema = boundedText(200);
const RoleMarkIdsSchema = z.array(MarkIdSchema).max(MAX_IDS_PER_ROLE);

export const AxisTitlesSchema = z.strictObject({
  x: PlanTitleSchema,
  y: PlanTitleSchema,
  size: PlanTitleSchema.nullable().default(null),
});

export const DerivedValueSchema = z.strictObject({
  function: z.enum(["count", "sum", "share_of_declared_whole", "convert", "negative_magnitude"]),
  version: SchemaVersionSchema,
  inputs: z.array(ElementIdSchema).min(1).max(MAX_IDS_PER_ROLE + 1),
  value: DerivedNumberSchema,
  unit: DerivedUnitSchema.nullable(),
  source_unit: DerivedUnitSchema.nullable().default(null),
  unit_table_version: SchemaVersionSchema.nullable().default(null),
  bin_lower: DerivedNumberSchema.nullable(),
  bin_upper: DerivedNumberSchema.nullable(),
}).superRefine((value, ctx) => {
  const negative = value.function === "negative_magnitude";
  if (negative) {
    if (value.inputs.length !== 1 || !value.inputs[0]!.startsWith("quantity-")) {
      reject(ctx, "a negative magnitude reads one source quantity", ["inputs"]);
    }
    if (compareDecimals(value.value, "0") > 0) {
      reject(ctx, "a negative magnitude is nonpositive", ["value"]);
    }
  }
  const converting = value.function === "convert"
    || (negative && (value.source_unit !== null || value.unit_table_version !== null));
  if (converting) {
    if (value.inputs.length !== 1) reject(ctx, "a conversion moves one value, so it reads one element", ["inputs"]);
    if (value.source_unit === null || value.unit === null) {
      reject(ctx, "a conversion records the unit it came from and the one it is in", ["source_unit"]);
    }
    if (value.source_unit === value.unit) reject(ctx, "a conversion between one unit and itself moved nothing", ["unit"]);
    if (value.unit_table_version === null) {
      reject(ctx, "a conversion records the table that said the two are one thing", ["unit_table_version"]);
    }
  } else if (value.source_unit !== null || value.unit_table_version !== null) {
    reject(ctx, `this function reads no unit table: ${value.function}`, ["source_unit"]);
  }
  if (value.function === "count" && value.unit !== null) {
    reject(ctx, "a count of things measures nothing, so it states no unit", ["unit"]);
  }
  if (value.function === "share_of_declared_whole") {
    if (value.inputs.length < 2) reject(ctx, "a share names its part and the parts that make the whole", ["inputs"]);
    if (value.unit !== "%") reject(ctx, "a share of a declared whole is a percentage", ["unit"]);
  }
  if (value.function === "sum" && value.inputs.length < 2) {
    reject(ctx, "a total of one element is that element", ["inputs"]);
  }
  const noLower = value.bin_lower === null;
  const noUpper = value.bin_upper === null;
  if (noLower !== noUpper) reject(ctx, "a bin has a floor and a ceiling, or it has neither", ["bin_lower"]);
  if (!noLower && value.function !== "count") {
    reject(ctx, "only a binned count is taken over an interval", ["bin_lower"]);
  }
});

export const VisualMarkSchema = z.strictObject({
  mark_id: MarkIdSchema,
  text: UntrustedLineSchema.nullable(),
  time: DateOrYearSchema.nullable().default(null),
  value: DerivedNumberSchema.nullable(),
  unit: DerivedUnitSchema.nullable(),
  source_text: UntrustedLineSchema.nullable(),
  element_id: ElementIdSchema.nullable(),
  derived: DerivedValueSchema.nullable(),
  label_source: z.literal("model").nullable().default(null),
}).superRefine((mark, ctx) => {
  if (mark.label_source === "model") {
    if (mark.text === null || [
      mark.element_id, mark.derived, mark.time, mark.value, mark.source_text,
    ].some(value => value !== null)) {
      reject(ctx, "a model label carries text, not a source reference or figure");
    }
  } else if ((mark.element_id === null) === (mark.derived === null)) {
    reject(ctx, "a mark is an element the article wrote or a derived value with a chain - never both, and never neither");
  }
  if (mark.text === null && mark.value === null && mark.time === null) {
    reject(ctx, "a mark names something or measures something");
  }
  if (mark.unit !== null && mark.value === null) {
    reject(ctx, "a unit is what a value measures, so a mark with no value states none", ["unit"]);
  }
  if (mark.time !== null && (
    mark.text === null
    || mark.value !== null
    || mark.element_id === null
    || !mark.element_id.startsWith("date-")
  )) {
    reject(ctx, "a time value keeps a date element and its source wording", ["time"]);
  }
  if (mark.derived !== null && (
    mark.value !== mark.derived.value || mark.unit !== mark.derived.unit
  )) {
    reject(ctx, "a derived mark is drawn at the figure and unit its chain computed", ["derived"]);
  }
});

export const VisualWholeSchema = z.strictObject({
  element_id: ElementIdSchema,
  text: UntrustedLineSchema,
}).superRefine((whole, ctx) => {
  if (!whole.element_id.startsWith("quantity-") || !whole.text.trim()) {
    reject(ctx, "a declared whole is a source quantity with readable text");
  }
});

export const VisualEncodingSchema = z.strictObject({
  category: RoleMarkIdsSchema,
  quantity: RoleMarkIdsSchema,
  quantity_x: RoleMarkIdsSchema,
  time: RoleMarkIdsSchema,
  series: RoleMarkIdsSchema,
  size: RoleMarkIdsSchema,
  bins: RoleMarkIdsSchema,
  entity: RoleMarkIdsSchema,
  event_label: RoleMarkIdsSchema,
});

type DecimalValue = { coefficient: bigint; scale: number };

function parseDecimal(value: string): DecimalValue {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = unsigned.split(".");
  const coefficient = BigInt(`${whole}${fraction}`) * (negative ? -1n : 1n);
  return { coefficient, scale: fraction.length };
}

function alignDecimals(left: DecimalValue, right: DecimalValue): [bigint, bigint, number] {
  const scale = Math.max(left.scale, right.scale);
  return [
    left.coefficient * 10n ** BigInt(scale - left.scale),
    right.coefficient * 10n ** BigInt(scale - right.scale),
    scale,
  ];
}

function compareDecimals(left: string, right: string): number {
  const [leftValue, rightValue] = alignDecimals(parseDecimal(left), parseDecimal(right));
  return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
}

function subtractDecimals(left: DecimalValue, right: DecimalValue): DecimalValue {
  const [leftValue, rightValue, scale] = alignDecimals(left, right);
  return { coefficient: leftValue - rightValue, scale };
}

function absentRole(...roles: string[][]): boolean {
  return roles.some(role => role.length > 0);
}

function distinct(values: readonly unknown[]): boolean {
  return new Set(values).size === values.length;
}

function validateVisualData(
  value: z.infer<typeof VisualDataShapeSchema>,
  ctx: z.RefinementCtx,
): void {
  const ids = value.marks.map(mark => mark.mark_id);
  if (!distinct(ids)) reject(ctx, "two marks share one id", ["marks"]);

  const held = new Set(ids);
  const drawn = Object.values(value.encoding).flat();
  const missing = [...new Set(drawn.filter(markId => !held.has(markId)))].sort();
  if (missing.length) {
    reject(ctx, "a channel names a mark this drawing does not carry", ["encoding"]);
    return;
  }
  if (!distinct(drawn)) reject(ctx, "one mark is drawn in two channels", ["encoding"]);
  if (ids.some(markId => !drawn.includes(markId))) reject(ctx, "a mark no channel draws", ["marks"]);

  if (value.emphasized_mark_id === null) {
    if (value.version < OPTIONAL_EMPHASIS_VERSION) {
      reject(ctx, "the historical data version requires an emphasized mark", ["emphasized_mark_id"]);
    }
  } else if (!value.encoding.quantity.includes(value.emphasized_mark_id)
    && (value.type !== "histogram" || !value.encoding.bins.includes(value.emphasized_mark_id))) {
    reject(ctx, "the emphasized mark must be a displayed quantity", ["emphasized_mark_id"]);
  }
  if (value.renderer_version !== VISUAL_RENDERER_VERSION) {
    reject(ctx, "the renderer version is not current", ["renderer_version"]);
  }
  const marksById = new Map(value.marks.map(mark => [mark.mark_id, mark]));
  const markFor = (id: string) => marksById.get(id)!;
  const modelLabelRoles = new Set(["category", "entity", "series"]);
  for (const [role, markIds] of Object.entries(value.encoding)) {
    if (!modelLabelRoles.has(role)
      && markIds.some(markId => markFor(markId).label_source === "model")) {
      reject(ctx, "model wording appears only in naming channels", ["encoding", role]);
    }
  }
  if (value.axis_titles !== null && (
    value.type === "pie"
    || (value.type !== "bubble" && value.axis_titles.size !== null)
  )) {
    reject(ctx, "axis titles apply only to displayed axes and bubble sizes", ["axis_titles"]);
  }
  if (value.type !== "histogram" && (
    value.histogram_unit !== null || value.histogram_unit_table_version !== null
  )) {
    reject(ctx, "only a histogram carries histogram unit provenance", ["histogram_unit"]);
  }
  if (value.type !== "pie" && value.type !== "stacked_bar" && (
    value.declared_whole_element_id !== null || value.declared_whole !== null
  )) {
    reject(ctx, "only a composition chart carries a declared whole", ["declared_whole"]);
  }

  const channels = value.encoding;
  if (value.type === "bar" || value.type === "dot") {
    if (!channels.category.length || channels.category.length !== channels.quantity.length) {
      reject(ctx, "bar and dot charts pair one category with each quantity", ["encoding"]);
    }
    if (channels.series.length && channels.series.length !== channels.quantity.length) {
      reject(ctx, "bar and dot charts pair one series label with each quantity", ["encoding", "series"]);
    }
    if (absentRole(
      channels.quantity_x, channels.time, channels.entity, channels.size,
      channels.bins, channels.event_label,
    )) {
      reject(ctx, "bar and dot charts draw only category, quantity and series channels", ["encoding"]);
    }
  } else if (value.type === "stacked_bar") {
    if (channels.category.length !== 1 || channels.quantity.length < 2
      || channels.series.length !== channels.quantity.length) {
      reject(ctx, "a stacked bar has one whole label and one series label per part", ["encoding"]);
    }
    if (absentRole(
      channels.quantity_x, channels.time, channels.entity, channels.size,
      channels.bins, channels.event_label,
    )) {
      reject(ctx, "a stacked bar draws only category, quantity and series channels", ["encoding"]);
    }
    const whole = channels.category.length ? markFor(channels.category[0]!) : null;
    const wholeId = value.declared_whole_element_id;
    if (whole === null || wholeId === null || !wholeId.startsWith("quantity-")
      || (whole.label_source !== "model"
        && (whole.element_id === null || !whole.element_id.startsWith("quantity-")))) {
      reject(ctx, "a stacked bar's whole label cites a source quantity", ["encoding", "category"]);
    }
    if ((whole !== null && whole.label_source !== "model" && whole.element_id !== wholeId)
      || value.declared_whole !== null) {
      reject(ctx, "a stacked bar's category mark is its declared whole", ["declared_whole"]);
    }
    const wholeInputs = new Set<string>();
    for (const markId of channels.quantity) {
      const part = markFor(markId);
      if (part.derived === null) {
        if (part.element_id !== null) wholeInputs.add(part.element_id);
      } else {
        for (const input of part.derived.inputs) wholeInputs.add(input);
      }
    }
    if (wholeId !== null && wholeInputs.has(wholeId)) {
      reject(ctx, "a stacked bar's declared whole is separate from its parts", ["declared_whole_element_id"]);
    }
    if (!distinct(channels.series.map(markId => markFor(markId).text))) {
      reject(ctx, "stacked-bar part labels must remain distinct", ["encoding", "series"]);
    }
    if (channels.quantity.some(markId => compareDecimals(markFor(markId).value ?? "0", "0") < 0)) {
      reject(ctx, "stacked-bar parts are non-negative quantities", ["encoding", "quantity"]);
    }
  } else if (value.type === "pie") {
    if (channels.quantity.length < 2 || channels.category.length !== channels.quantity.length
      || value.declared_whole_element_id === null || value.declared_whole === null
      || value.declared_whole.element_id !== value.declared_whole_element_id) {
      reject(ctx, "a pie pairs each part with a source category and declared whole", ["encoding"]);
    }
    if (!distinct(channels.category.map(markId => markFor(markId).text))) {
      reject(ctx, "pie category names remain distinct", ["encoding", "category"]);
    }
    for (const markId of channels.category) {
      const category = markFor(markId);
      if (category.label_source !== "model" && (
        category.element_id === null
        || !["entity-", "place-", "date-"].some(prefix => category.element_id!.startsWith(prefix))
      )) {
        reject(ctx, "pie categories cite source labels or name their model origin", ["encoding", "category"]);
      }
    }
    const partIds: string[] = [];
    for (const markId of channels.quantity) {
      const part = markFor(markId);
      const derived = part.derived;
      if (derived === null || derived.function !== "share_of_declared_whole"
        || derived.inputs.length !== 2
        || derived.inputs[1] !== value.declared_whole_element_id
        || part.unit !== "%"
        || compareDecimals(part.value ?? "0", "0") < 0
        || compareDecimals(part.value ?? "0", "100") > 0) {
        reject(ctx, "every pie slice is a bounded share of its declared whole", ["encoding", "quantity"]);
      }
      if (derived !== null) partIds.push(derived.inputs[0]!);
    }
    if (!distinct(partIds) || partIds.some(id => (
      !id.startsWith("quantity-") || id === value.declared_whole_element_id
    ))) {
      reject(ctx, "pie slices cite distinct source quantity parts", ["encoding", "quantity"]);
    }
    if (absentRole(
      channels.quantity_x, channels.time, channels.series, channels.entity,
      channels.size, channels.bins, channels.event_label,
    )) {
      reject(ctx, "a pie draws only category and quantity channels", ["encoding"]);
    }
  } else if (value.type === "histogram") {
    if (channels.bins.length < 2 || channels.bins.length > MAX_IDS_PER_ROLE) {
      reject(ctx, "a histogram carries between two and eight bins", ["encoding", "bins"]);
    }
    if (absentRole(
      channels.category, channels.quantity, channels.quantity_x, channels.time,
      channels.series, channels.size, channels.entity, channels.event_label,
    )) {
      reject(ctx, "a histogram draws only its bins channel", ["encoding"]);
    }
    if (value.histogram_unit_table_version !== null && value.histogram_unit === null) {
      reject(ctx, "a unit-table stamp requires a histogram unit", ["histogram_unit_table_version"]);
    }
    const edges: Array<{ lower: DecimalValue; upper: DecimalValue }> = [];
    const cited: string[] = [];
    for (const markId of channels.bins) {
      const mark = markFor(markId);
      const derived = mark.derived;
      if (derived === null || derived.function !== "count"
        || derived.bin_lower === null || derived.bin_upper === null
        || mark.unit !== null
        || compareDecimals(mark.value ?? "0", "0") <= 0
        || compareDecimals(mark.value ?? "0", String(derived.inputs.length)) !== 0
        || derived.inputs.some(id => !id.startsWith("quantity-"))) {
        reject(ctx, "each histogram bin is a non-empty count with bounds and inputs", ["encoding", "bins"]);
        continue;
      }
      edges.push({
        lower: parseDecimal(derived.bin_lower),
        upper: parseDecimal(derived.bin_upper),
      });
      cited.push(...derived.inputs);
    }
    if (edges.length === channels.bins.length && edges.length > 0) {
      const widths = edges.map(({ lower, upper }) => subtractDecimals(upper, lower));
      const maxWidth = widths.reduce((a, b) => compareDecimals(
        decimalString(a), decimalString(b),
      ) >= 0 ? a : b);
      const minWidth = widths.reduce((a, b) => compareDecimals(
        decimalString(a), decimalString(b),
      ) <= 0 ? a : b);
      const widthDifference = subtractDecimals(maxWidth, minWidth);
      const edgeScale = Math.max(...edges.flatMap(({ lower, upper }) => [lower.scale, upper.scale]));
      const quantum = { coefficient: 1n, scale: edgeScale };
      if (edges.some(({ lower, upper }) => compareDecimals(decimalString(lower), decimalString(upper)) >= 0)
        || edges.some((edge, index) => index > 0
          && compareDecimals(decimalString(edges[index - 1]!.upper), decimalString(edge.lower)) !== 0)
        || compareDecimals(decimalString(widthDifference), decimalString(quantum)) > 0
        || !distinct(cited)) {
        reject(ctx, "histogram bins have equal-width contiguous edges and distinct inputs", ["encoding", "bins"]);
      }
    }
  } else if (value.type === "slope") {
    const pairCount = Math.floor(channels.quantity.length / 2);
    if (channels.time.length !== 2 || channels.quantity.length < 4
      || channels.quantity.length % 2 !== 0) {
      reject(ctx, "a slope chart pairs at least two quantities across two times", ["encoding"]);
    }
    if (!channels.entity.length && !channels.series.length) {
      reject(ctx, "a slope chart needs an entity or series label for each line", ["encoding"]);
    }
    if (channels.entity.length && channels.entity.length !== pairCount) {
      reject(ctx, "a slope chart has one entity label for each pair of quantities", ["encoding", "entity"]);
    }
    if (channels.series.length && channels.series.length !== pairCount) {
      reject(ctx, "a slope chart has one series label for each pair of quantities", ["encoding", "series"]);
    }
    if (absentRole(
      channels.category, channels.quantity_x, channels.size, channels.bins, channels.event_label,
    )) {
      reject(ctx, "a slope chart carries only time, quantity, entity and series channels", ["encoding"]);
    }
    const times = channels.time.map(markId => markFor(markId));
    if (times.length === 2 && (
      times[0]!.time === null || times[1]!.time === null
      || times[0]!.time === times[1]!.time
      || times[0]!.text === times[1]!.text
    )) {
      reject(ctx, "a slope chart needs two distinct time labels", ["encoding", "time"]);
    }
    if (!channels.entity.length
      && !distinct(channels.series.map(markId => markFor(markId).text))) {
      reject(ctx, "a slope chart needs distinct series labels when entity labels are absent", ["encoding", "series"]);
    }
  } else if (value.type === "scatter" || value.type === "bubble") {
    const count = channels.quantity.length;
    if (!count || channels.quantity_x.length !== count || channels.entity.length !== count
      || (value.type === "bubble" && channels.size.length !== count)) {
      reject(ctx, value.type === "scatter"
        ? "a scatter pairs one entity with both measures"
        : "a bubble pairs one entity with both positions and size", ["encoding"]);
    }
    if (channels.series.length && channels.series.length !== count) {
      reject(ctx, value.type === "scatter"
        ? "a scatter pairs one series label with every point"
        : "a bubble pairs one series label with every point", ["encoding", "series"]);
    }
    if (value.type === "scatter" && absentRole(
      channels.category, channels.time, channels.size, channels.bins, channels.event_label,
    )) {
      reject(ctx, "a scatter carries only entity, quantity_x, quantity and series", ["encoding"]);
    }
    if (value.type === "bubble" && absentRole(
      channels.category, channels.time, channels.bins, channels.event_label,
    )) {
      reject(ctx, "a bubble carries only entity, quantity_x, quantity, size and series", ["encoding"]);
    }
    const entities = channels.entity.map(markId => markFor(markId));
    if (entities.some(mark => mark.label_source !== "model" && (
      mark.element_id === null
      || !mark.element_id.startsWith("entity-") && !mark.element_id.startsWith("place-")
    ))) {
      reject(ctx, value.type === "scatter"
        ? "scatter entities need source references or model labels"
        : "bubble entities need source references or model labels", ["encoding", "entity"]);
    }
    const sourceIds = entities.flatMap(mark => mark.element_id === null ? [] : [mark.element_id]);
    if (!distinct(sourceIds) || !distinct(entities.map(mark => mark.text))) {
      reject(ctx, value.type === "scatter"
        ? "scatter entity labels must be distinct"
        : "bubble entity labels must be distinct", ["encoding", "entity"]);
    }
    if (value.type === "bubble" && channels.size.some(markId => (
      compareDecimals(markFor(markId).value ?? "0", "0") <= 0
    ))) {
      reject(ctx, "bubble size measures must be positive", ["encoding", "size"]);
    }
  } else if (value.type === "line") {
    if (channels.quantity.length < 2 || channels.time.length !== channels.quantity.length) {
      reject(ctx, "a line chart pairs at least two quantities with dates", ["encoding"]);
    }
    if (channels.series.length && channels.series.length !== channels.quantity.length) {
      reject(ctx, "a line chart pairs one series label with each quantity", ["encoding", "series"]);
    }
    if (absentRole(
      channels.category, channels.quantity_x, channels.entity, channels.size,
      channels.bins, channels.event_label,
    )) {
      reject(ctx, "a line chart carries only time, quantity and optional series channels", ["encoding"]);
    }
    const times = channels.time.map(markId => markFor(markId).time);
    if (times.some(time => time === null)) {
      reject(ctx, "a line chart needs a canonical date for each time mark", ["encoding", "time"]);
    }
    const precisions = new Set(times.flatMap(time => time === null ? [] : [time.length]));
    if (precisions.size > 1) reject(ctx, "a line chart cannot mix year and day precision", ["encoding", "time"]);
    const labels = channels.series.length
      ? channels.series.map(markId => markFor(markId).text ?? "")
      : channels.quantity.map(() => "");
    const datesBySeries = new Map<string, Set<string>>();
    for (const [index, time] of times.entries()) {
      if (time === null) continue;
      const dates = datesBySeries.get(labels[index]!) ?? new Set<string>();
      if (dates.has(time)) reject(ctx, "a line chart has two readings for one series and date", ["encoding", "time"]);
      dates.add(time);
      datesBySeries.set(labels[index]!, dates);
    }
    if ([...datesBySeries.values()].some(dates => dates.size < 2)) {
      reject(ctx, "each line series needs at least two dates", ["encoding", "time"]);
    }
  } else {
    reject(ctx, `${value.type} has no current story-chart data shape`, ["type"]);
  }

  const timeIds = new Set(channels.time);
  if (value.marks.some(mark => (mark.time !== null) !== timeIds.has(mark.mark_id))) {
    reject(ctx, "only time-channel marks carry a canonical date", ["encoding", "time"]);
  }
  const textMarkIds = [
    ...channels.category, ...channels.time, ...channels.series, ...channels.entity,
  ];
  if (textMarkIds.some(markId => {
    const mark = markFor(markId);
    return !mark.text?.trim() || mark.value !== null;
  })) {
    reject(ctx, "every drawn category, time, series and entity mark needs text", ["marks"]);
  }
  const valueMarkIds = [
    ...channels.quantity, ...channels.quantity_x, ...channels.size,
    ...(value.type === "histogram" ? channels.bins : []),
  ];
  if (valueMarkIds.some(markId => {
    const mark = markFor(markId);
    return mark.value === null || mark.text !== null;
  })) {
    reject(ctx, "every quantity mark carries a value and no text", ["marks"]);
  }
}

function decimalString(value: DecimalValue): string {
  const negative = value.coefficient < 0n;
  const digits = (negative ? -value.coefficient : value.coefficient).toString().padStart(value.scale + 1, "0");
  const rendered = value.scale
    ? `${digits.slice(0, -value.scale)}.${digits.slice(-value.scale)}`
    : digits;
  return `${negative ? "-" : ""}${rendered}`;
}

const VisualDataShapeSchema = z.strictObject({
  version: SchemaVersionSchema.default(VISUAL_DATA_VERSION),
  item_id: DigestItemIdSchema,
  type: VisualTypeSchema,
  renderer_version: SchemaVersionSchema,
  histogram_unit: DerivedUnitSchema.nullable().default(null),
  histogram_unit_table_version: SchemaVersionSchema.nullable().default(null),
  declared_whole_element_id: ElementIdSchema.nullable(),
  declared_whole: VisualWholeSchema.nullable(),
  title: PlanTitleSchema.nullable(),
  caption: PlanCaptionSchema.nullable(),
  axis_titles: AxisTitlesSchema.nullable().default(null),
  emphasized_mark_id: MarkIdSchema.nullable(),
  marks: z.array(VisualMarkSchema).min(1).max(MAX_VISUAL_MARKS),
  encoding: VisualEncodingSchema,
});

export const VisualDataSchema = VisualDataShapeSchema.superRefine(validateVisualData).meta({
  version: VISUAL_DATA_VERSION,
  changelog,
  readCompatibility: "absent version defaults to the current contract; historical versions remain readable; emphasis may be null from 2026-11-21 onward; renderer_version must match the current renderer; omitted optional axis titles, histogram provenance, mark time and model-label origin read as null",
});

export type VisualType = z.infer<typeof VisualTypeSchema>;
export type EncodingRole = z.infer<typeof EncodingRoleSchema>;
export type AxisTitles = z.infer<typeof AxisTitlesSchema>;
export type DerivedValue = z.infer<typeof DerivedValueSchema>;
export type VisualMark = z.infer<typeof VisualMarkSchema>;
export type VisualWhole = z.infer<typeof VisualWholeSchema>;
export type VisualEncoding = z.infer<typeof VisualEncodingSchema>;
export type VisualData = z.infer<typeof VisualDataSchema>;
