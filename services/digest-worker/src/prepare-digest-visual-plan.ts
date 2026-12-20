/** Turn a bounded visual reply into a source-backed plan for the shared compiler. */
import { createHash } from "node:crypto";
import { AxisTitlesSchema } from "@idhazh/common-contracts/schemas/visual-data";
import {
  PLAN_VOCABULARY_VERSION,
  VisualCompileError,
  VisualPlanSchema,
  validateVisualPlan,
} from "@idhazh/visuals";
import type {
  VisualElement,
  VisualElementTable,
  VisualPlan,
  VisualType,
  VisualsConfig,
} from "@idhazh/visuals";
import { z } from "zod";
import type { DigestVisualCandidate } from "./prepare-digest-visual-candidates";
import {
  digestTimeCandidates,
  digestEvidenceForms,
  plainDigestChartWords,
} from "./prepare-digest-visual-candidates";

export const DIGEST_VISUAL_MODEL_REASON_MAX_WORDS = 20;

const CHART_WORDS = /^[^"\\\r\n<>]{1,80}$/u;
const ChartWordsSchema = z.string().regex(CHART_WORDS);
const AxisTitlesReplySchema = z.strictObject({
  x: ChartWordsSchema,
  y: ChartWordsSchema,
  size: ChartWordsSchema.nullable().optional(),
});

type Reading = {
  evidence_id: string;
  interpretation: "as_stated" | "negative_magnitude";
};
type NamedReading = { reading: Reading; label: string };
type CategoryReading = NamedReading & { series?: string | null };
type DatedReading = { date: string; reading: Reading; series?: string | null };
type Change = { start: Reading; end: Reading; label: string };
type Point = { x: Reading; y: Reading; label: string; series?: string | null };
type SizedPoint = Point & { size: Reading };

type DigestVisualProposal =
  | {
    type: "bar" | "dot";
    title: string;
    axis_titles: z.infer<typeof AxisTitlesReplySchema>;
    comparison_basis: string;
    rows: CategoryReading[];
  }
  | {
    type: "line";
    title: string;
    axis_titles: z.infer<typeof AxisTitlesReplySchema>;
    rows: DatedReading[];
  }
  | {
    type: "slope";
    title: string;
    axis_titles: z.infer<typeof AxisTitlesReplySchema>;
    comparison_basis: string;
    start_date: string;
    end_date: string;
    rows: Change[];
  }
  | {
    type: "scatter";
    title: string;
    x_measure: string;
    y_measure: string;
    rows: Point[];
  }
  | {
    type: "bubble";
    title: string;
    x_measure: string;
    y_measure: string;
    size_measure: string;
    rows: SizedPoint[];
  }
  | {
    type: "pie";
    title: string;
    whole: NamedReading;
    rows: NamedReading[];
  }
  | {
    type: "stacked_bar";
    title: string;
    axis_titles: z.infer<typeof AxisTitlesReplySchema>;
    measure: string;
    whole: NamedReading;
    rows: NamedReading[];
  }
  | {
    type: "histogram";
    title: string;
    axis_titles: z.infer<typeof AxisTitlesReplySchema>;
    group: string;
    rows: Reading[];
  };

type PlanDecision = {
  decision: "none" | "visual";
  plan: VisualPlan;
  model_reason: string | null;
  rejections: ReturnType<typeof validateVisualPlan>;
};

function evidenceEnum(ids: readonly string[] | null): z.ZodType<string> {
  if (ids === null) return z.string().min(1);
  if (ids.length === 0) throw new Error("A chart reply schema requires source evidence IDs");
  return z.enum(ids as [string, ...string[]]);
}

function readingSchema(ids: readonly string[] | null, statedOnly = false) {
  return z.strictObject({
    evidence_id: evidenceEnum(ids),
    interpretation: statedOnly
      ? z.literal("as_stated")
      : z.enum(["as_stated", "negative_magnitude"]),
  });
}

function namedReadingSchema(reading: z.ZodType<Reading>) {
  return z.strictObject({ reading, label: ChartWordsSchema });
}

function rowsSchema<T extends z.ZodTypeAny>(row: T, maximum: number) {
  return z.array(row).min(2).max(maximum);
}

function seriesSchema<T extends z.ZodType<{ series?: string | null }>>(row: T, maximum: number) {
  return rowsSchema(row, maximum).superRefine((rows, context) => {
    const present = rows.filter(value => value.series !== null && value.series !== undefined).length;
    if (present !== 0 && present !== rows.length) {
      context.addIssue({
        code: "custom",
        message: "Series labels must cover every row or none.",
      });
    }
  });
}

function proposalSchema(
  forms: readonly VisualType[],
  candidates: readonly DigestVisualCandidate[] | null,
  visuals: Pick<VisualsConfig, "max_chart_points" | "max_pie_parts">,
) {
  const quantityIds = candidates === null ? null : candidates
    .filter(candidate => candidate.element.kind === "quantity")
    .map(candidate => candidate.evidence_id);
  const dateIds = candidates === null ? null : digestTimeCandidates(candidates).map(candidate => candidate.evidence_id);
  const reading = readingSchema(quantityIds);
  const statedReading = readingSchema(quantityIds, true);
  const named = namedReadingSchema(reading);
  const namedRows = rowsSchema(named, visuals.max_chart_points);
  const common = { title: ChartWordsSchema };
  const axis = { axis_titles: AxisTitlesReplySchema };
  const branches: z.ZodTypeAny[] = [];

  if (forms.some(form => form === "bar" || form === "dot")) {
    const comparisonForms = forms.filter(
      (form): form is "bar" | "dot" => form === "bar" || form === "dot",
    );
    branches.push(z.strictObject({
      ...common,
      ...axis,
      type: z.enum(comparisonForms as ["bar" | "dot", ...("bar" | "dot")[]]),
      comparison_basis: ChartWordsSchema,
      rows: seriesSchema(z.strictObject({
        ...named.shape,
        series: ChartWordsSchema.nullable().optional(),
      }), visuals.max_chart_points),
    }));
  }
  if (forms.includes("line") && (dateIds === null || dateIds.length > 0)) {
    branches.push(z.strictObject({
      ...common,
      ...axis,
      type: z.literal("line"),
      rows: seriesSchema(z.strictObject({
        date: evidenceEnum(dateIds),
        reading,
        series: ChartWordsSchema.nullable().optional(),
      }), visuals.max_chart_points),
    }));
  }
  if (forms.includes("slope") && (dateIds === null || dateIds.length > 0)) {
    branches.push(z.strictObject({
      ...common,
      ...axis,
      type: z.literal("slope"),
      comparison_basis: ChartWordsSchema,
      start_date: evidenceEnum(dateIds),
      end_date: evidenceEnum(dateIds),
      rows: rowsSchema(z.strictObject({
        start: reading,
        end: reading,
        label: ChartWordsSchema,
      }), Math.floor(visuals.max_chart_points / 2)),
    }));
  }
  if (forms.includes("scatter")) {
    branches.push(z.strictObject({
      ...common,
      type: z.literal("scatter"),
      x_measure: ChartWordsSchema,
      y_measure: ChartWordsSchema,
      rows: seriesSchema(z.strictObject({
        x: reading,
        y: reading,
        label: ChartWordsSchema,
        series: ChartWordsSchema.nullable().optional(),
      }), visuals.max_chart_points),
    }));
  }
  if (forms.includes("bubble")) {
    branches.push(z.strictObject({
      ...common,
      type: z.literal("bubble"),
      x_measure: ChartWordsSchema,
      y_measure: ChartWordsSchema,
      size_measure: ChartWordsSchema,
      rows: seriesSchema(z.strictObject({
        x: reading,
        y: reading,
        size: reading,
        label: ChartWordsSchema,
        series: ChartWordsSchema.nullable().optional(),
      }), visuals.max_chart_points),
    }));
  }
  if (forms.includes("pie")) {
    branches.push(z.strictObject({
      ...common,
      type: z.literal("pie"),
      whole: named,
      rows: rowsSchema(named, visuals.max_pie_parts),
    }));
  }
  if (forms.includes("stacked_bar")) {
    branches.push(z.strictObject({
      ...common,
      ...axis,
      type: z.literal("stacked_bar"),
      measure: ChartWordsSchema,
      whole: named,
      rows: namedRows,
    }));
  }
  if (forms.includes("histogram")) {
    branches.push(z.strictObject({
      ...common,
      ...axis,
      type: z.literal("histogram"),
      group: ChartWordsSchema,
      rows: rowsSchema(statedReading, visuals.max_chart_points),
    }));
  }
  if (branches.length === 0) throw new Error("No supported chart form can use the supplied evidence");

  return z.strictObject({
    visual: z.union([z.null(), ...branches] as [z.ZodTypeAny, ...z.ZodTypeAny[]]),
    model_reason: z.string().optional(),
  });
}

export function digestVisualReplySchema(input: {
  forms: readonly VisualType[];
  candidates: readonly DigestVisualCandidate[];
  visuals: Pick<VisualsConfig, "max_chart_points" | "max_pie_parts">;
}) {
  return proposalSchema(input.forms, input.candidates, input.visuals);
}

export function digestGeneralVisualReplySchema(input: {
  forms: readonly VisualType[];
  visuals: Pick<VisualsConfig, "max_chart_points" | "max_pie_parts">;
}) {
  return proposalSchema(input.forms, null, input.visuals);
}

export function digestConfiguredVisualForms(configuredForms: readonly VisualType[]): VisualType[] {
  const supported = new Set<VisualType>([
    "bar", "dot", "line", "slope", "scatter", "bubble", "pie", "stacked_bar", "histogram",
  ]);
  return configuredForms.filter(form => supported.has(form));
}

export function digestSupportedVisualForms(
  configuredForms: readonly VisualType[],
  candidates: readonly DigestVisualCandidate[],
): VisualType[] {
  return digestEvidenceForms(
    digestConfiguredVisualForms(configuredForms),
    candidates,
  );
}

function codePointLength(text: string): number {
  return Array.from(text).length;
}

function checkSourceTable(table: VisualElementTable, text: string): void {
  if (
    table.source_text_length !== codePointLength(text)
    || table.source_text_hash !== createHash("sha256").update(text, "utf8").digest("hex")
  ) throw new Error("Digest visual elements do not belong to the supplied source text");
  const codepoints = Array.from(text);
  for (const element of table.elements) {
    if (codepoints.slice(element.span_start, element.span_end).join("") !== element.span_excerpt) {
      throw new Error(`Digest visual source span drifted for ${element.element_id}`);
    }
  }
}

function plainWords(values: readonly string[]): boolean {
  return values.every(value => Array.from(value).length <= 80 && plainDigestChartWords(value));
}

function checkedSeries(values: readonly (string | null | undefined)[]): string[] {
  const present = values.filter((value): value is string => value !== null && value !== undefined);
  if (present.length > 0 && present.length !== values.length) {
    throw new Error("Digest visual series labels must cover every row or none");
  }
  return present;
}

function makeVisualPlan(input: {
  proposal: DigestVisualProposal;
  candidates: readonly DigestVisualCandidate[];
  text: string;
  table: VisualElementTable;
}): VisualPlan {
  checkSourceTable(input.table, input.text);
  const readings = new Map(
    input.candidates
      .filter(candidate => candidate.element.kind === "quantity")
      .map(candidate => [candidate.evidence_id, candidate.element]),
  );
  const dates = new Map(
    digestTimeCandidates(input.candidates)
      .map(candidate => [candidate.evidence_id, candidate.element]),
  );
  const roleIds: Record<string, string[]> = {
    category: [],
    quantity: [],
    quantity_x: [],
    time: [],
    series: [],
    size: [],
    bins: [],
    entity: [],
    event_label: [],
  };
  const orderedElementIds: string[] = [];
  const negativeIds: string[] = [];
  const interpretations = new Map<string, string>();
  const addedToPlan = new Set<string>();
  const take = (reading: Reading, includeInChannelOrder = true): string => {
    const element = readings.get(reading.evidence_id);
    if (!element || element.kind !== "quantity") {
      throw new Error("A digest visual reading needs a supplied quantity occurrence");
    }
    const previous = interpretations.get(element.element_id);
    if (previous !== undefined && previous !== reading.interpretation) {
      throw new VisualCompileError("One digest quantity occurrence cannot have two interpretations");
    }
    interpretations.set(element.element_id, reading.interpretation);
    if (includeInChannelOrder && !addedToPlan.has(element.element_id)) {
      orderedElementIds.push(element.element_id);
      addedToPlan.add(element.element_id);
    }
    if (reading.interpretation === "negative_magnitude" && !negativeIds.includes(element.element_id)) {
      negativeIds.push(element.element_id);
    }
    return element.element_id;
  };
  const number = (role: string, reading: Reading): void => {
    roleIds[role]!.push(take(reading));
  };
  const date = (evidenceId: string): string => {
    const element = dates.get(evidenceId);
    if (!element || element.kind !== "date" || element.value === null) {
      throw new Error("A digest visual time role needs a supplied date occurrence");
    }
    roleIds.time!.push(element.element_id);
    if (!addedToPlan.has(element.element_id)) {
      orderedElementIds.push(element.element_id);
      addedToPlan.add(element.element_id);
    }
    return element.value;
  };
  let declaredWhole: string | null = null;
  let presentation: {
    axis_titles: z.infer<typeof AxisTitlesSchema> | null;
    category: string[];
    entity: string[];
    series: string[];
  } = { axis_titles: null, category: [], entity: [], series: [] };
  let purpose: VisualPlan["purpose"];

  const proposal = input.proposal;
  if (proposal.type === "scatter" || proposal.type === "bubble") {
    const size = proposal.type === "bubble" ? proposal.size_measure : null;
    presentation = {
      axis_titles: AxisTitlesSchema.parse({
        x: proposal.x_measure,
        y: proposal.y_measure,
        size,
      }),
      category: [],
      entity: proposal.rows.map(row => row.label),
      series: checkedSeries(proposal.rows.map(row => row.series)),
    };
    for (const row of proposal.rows) {
      number("quantity_x", row.x);
      number("quantity", row.y);
    }
    if (proposal.type === "bubble") {
      for (const row of proposal.rows) number("size", row.size);
    }
    purpose = "relationship";
  } else if (proposal.type === "bar" || proposal.type === "dot") {
    presentation = {
      axis_titles: AxisTitlesSchema.parse(proposal.axis_titles),
      category: proposal.rows.map(row => row.label),
      entity: [],
      series: checkedSeries(proposal.rows.map(row => row.series)),
    };
    for (const row of proposal.rows) number("quantity", row.reading);
    purpose = "comparison";
  } else if (proposal.type === "line") {
    presentation = {
      axis_titles: AxisTitlesSchema.parse(proposal.axis_titles),
      category: [],
      entity: [],
      series: checkedSeries(proposal.rows.map(row => row.series)),
    };
    for (const row of proposal.rows) {
      date(row.date);
      number("quantity", row.reading);
    }
    purpose = "trend";
  } else if (proposal.type === "slope") {
    presentation = {
      axis_titles: AxisTitlesSchema.parse(proposal.axis_titles),
      category: [],
      entity: proposal.rows.map(row => row.label),
      series: [],
    };
    const start = date(proposal.start_date);
    const end = date(proposal.end_date);
    if (start.length !== end.length || start >= end) {
      throw new VisualCompileError("A digest slope needs ordered dates at the same precision");
    }
    for (const row of proposal.rows) {
      number("quantity", row.start);
      number("quantity", row.end);
    }
    purpose = "change";
  } else if (proposal.type === "pie") {
    declaredWhole = take(proposal.whole.reading, false);
    presentation = {
      axis_titles: null,
      category: proposal.rows.map(row => row.label),
      entity: [],
      series: [],
    };
    for (const row of proposal.rows) number("quantity", row.reading);
    purpose = "composition";
  } else if (proposal.type === "stacked_bar") {
    declaredWhole = take(proposal.whole.reading, false);
    presentation = {
      axis_titles: AxisTitlesSchema.parse(proposal.axis_titles),
      category: [proposal.whole.label],
      entity: [],
      series: proposal.rows.map(row => row.label),
    };
    for (const row of proposal.rows) number("quantity", row.reading);
    purpose = "composition";
  } else if (proposal.type === "histogram") {
    presentation = {
      axis_titles: AxisTitlesSchema.parse(proposal.axis_titles),
      category: [],
      entity: [],
      series: [],
    };
    for (const row of proposal.rows) number("bins", row);
    purpose = "distribution";
  } else {
    throw new Error("The digest visual proposal type is not supported");
  }

  const labels = [
    proposal.title,
    ...("comparison_basis" in proposal ? [proposal.comparison_basis] : []),
    ...("group" in proposal ? [proposal.group] : []),
    ...("measure" in proposal ? [proposal.measure] : []),
    ...("x_measure" in proposal ? [proposal.x_measure] : []),
    ...("y_measure" in proposal ? [proposal.y_measure] : []),
    ...("size_measure" in proposal ? [proposal.size_measure] : []),
    ...presentation.category,
    ...presentation.entity,
    ...presentation.series,
    ...(presentation.axis_titles === null
      ? []
      : [
        presentation.axis_titles.x,
        presentation.axis_titles.y,
        ...(presentation.axis_titles.size === null ? [] : [presentation.axis_titles.size]),
      ]),
  ];
  if (!plainWords(labels)) throw new VisualCompileError("Digest visual wording is not safe plain text");
  if (presentation.axis_titles?.size && proposal.type !== "bubble") {
    throw new VisualCompileError("Only a bubble chart has a size measure");
  }

  if (declaredWhole !== null && !addedToPlan.has(declaredWhole)) {
    orderedElementIds.push(declaredWhole);
    addedToPlan.add(declaredWhole);
  }
  const axisTitles = presentation.axis_titles === null
    ? null
    : AxisTitlesSchema.parse(presentation.axis_titles);
  const parsed = VisualPlanSchema.parse({
    decision: "visual",
    purpose,
    type: proposal.type,
    declared_whole_element_id: declaredWhole,
    encodings: roleIds,
    element_ids: orderedElementIds,
    negative_magnitude_element_ids: negativeIds,
    presentation: {
      axis_titles: axisTitles,
      category: presentation.category,
      entity: presentation.entity,
      series: presentation.series,
    },
    why: "Prepared from model wording and supplied source readings.",
    title: proposal.title,
    caption: null,
    plan_version: PLAN_VOCABULARY_VERSION,
  });
  return parsed;
}

function modelReason(value: string | undefined): string | null {
  if (value === undefined || !plainDigestChartWords(value)) return null;
  const words = value.trim().split(/\s+/u);
  if (
    words.length < 1
    || words.length > DIGEST_VISUAL_MODEL_REASON_MAX_WORDS
    || /[<>`]/u.test(value)
  ) return null;
  return value;
}

function makeDeclinedPlan(reason: string | null): VisualPlan {
  return VisualPlanSchema.parse({
    decision: "none",
    purpose: null,
    type: null,
    declared_whole_element_id: null,
    encodings: {
      category: [],
      quantity: [],
      quantity_x: [],
      time: [],
      series: [],
      size: [],
      bins: [],
      entity: [],
      event_label: [],
    },
    element_ids: [],
    negative_magnitude_element_ids: [],
    labels: [],
    display_labels: {},
    presentation: null,
    annotations: [],
    why: reason ?? "The model declined a chart.",
    title: null,
    caption: null,
    confidence: null,
    plan_version: PLAN_VOCABULARY_VERSION,
  });
}

export function prepareDigestVisualPlan(input: {
  reply: unknown;
  forms: readonly VisualType[];
  candidates: readonly DigestVisualCandidate[];
  text: string;
  table: VisualElementTable;
  visuals: VisualsConfig;
}): PlanDecision {
  const parsed = proposalSchema(input.forms, input.candidates, input.visuals).parse(input.reply) as {
    visual: DigestVisualProposal | null;
    model_reason?: string;
  };
  const reason = modelReason(parsed.model_reason);
  if (parsed.visual === null) {
    return {
      decision: "none",
      plan: makeDeclinedPlan(reason),
      model_reason: reason,
      rejections: [],
    };
  }
  const plan = makeVisualPlan({
    proposal: parsed.visual,
    candidates: input.candidates,
    text: input.text,
    table: input.table,
  });
  return {
    decision: "visual",
    plan,
    model_reason: reason,
    rejections: validateVisualPlan(plan, input.table, input.visuals),
  };
}
