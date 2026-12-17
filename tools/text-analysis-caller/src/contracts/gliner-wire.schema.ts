/** Which settings, HTTP payloads, and stderr CloudEvents belong to the GLiNER2 API? */
import { CloudEventSchema } from "@idhazh/common-contracts/schemas/cloud-event";
import { readTraceContext } from "@idhazh/common-contracts/propagate-trace-context";
import { z } from "zod";
import { isNonblankUtf8, sliceCodepoints, toCodepoints } from "../codepoints";
import {
  ConfidenceSchema,
  NonblankUtf8Schema,
  SettingsChangeSchema,
} from "./caller-settings.schema";
import { SpacyListenerSettingsSchema } from "./spacy-wire.schema";

export const GLINER_WIRE_CONTRACT_VERSION = "2026-12-17" as const;
export const GLINER_SETTINGS_VERSION = "2026-12-17" as const;
export const PREVIOUS_GLINER_SETTINGS_VERSION = "2026-11-10" as const;
export const INITIAL_GLINER_API_VERSION = "2026-11-08" as const;
export const GLINER_SETTINGS_PATH = "config/text-analysis/gliner/settings.json" as const;
export const GLINER_ANALYZE_PATH = "/api/2026-11-08/analyze-text-gliner" as const;
export const GLINER_HEALTH_PATH = "/api/2026-11-08/get-gliner-health" as const;
export const GLINER_EVENT_SOURCE = "/services/text-analysis/gliner" as const;

export const DEFAULT_GLINER_LISTENER = {
  host: "127.0.0.1" as const,
  port: 3021,
  max_body_bytes: 1_048_576,
  body_read_timeout_ms: 5_000,
  shutdown_timeout_ms: 15_000,
};

const GlinerModelSettingsSchema = z.strictObject({
  repo: z.string().min(3).refine(value => {
    const parts = value.split("/");
    return parts.length === 2
      && parts.every(part => part.length > 0 && !part.startsWith(".") && !part.endsWith("."))
      && !/\s/.test(value);
  }, "Model repository must be a valid namespace/name Hub identifier"),
  base_url: z.string().refine(value => {
    if (/\s/.test(value)) return false;
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:"
        && parsed.hostname.length > 0
        && parsed.username === ""
        && parsed.password === ""
        && parsed.search === ""
        && parsed.hash === "";
    } catch {
      return false;
    }
  }, "Model endpoint must be a safe HTTPS base URL"),
});

const GlinerLoggingSettingsSchema = z.strictObject({
  level: z.enum(["INFO", "WARNING", "ERROR"]).default("INFO"),
  max_event_bytes: z.int().positive().default(4096),
});

function hasOrderedUniqueChangelog(
  version: string,
  changelog: readonly { version: string }[],
): boolean {
  const versions = changelog.map(entry => entry.version);
  const uniqueDescending = [...new Set(versions)].sort().reverse();
  return versions[0] === version
    && versions.length === uniqueDescending.length
    && versions.every((item, index) => item === uniqueDescending[index]);
}

const GlinerSettings20261108Schema = z.strictObject({
  version: z.literal(INITIAL_GLINER_API_VERSION),
  changelog: z.array(SettingsChangeSchema).min(1).max(5),
  enabled: z.boolean().default(true),
  model: GlinerModelSettingsSchema,
  logging: GlinerLoggingSettingsSchema.default({ level: "INFO", max_event_bytes: 4096 }),
}).refine(v => hasOrderedUniqueChangelog(v.version, v.changelog));

const GlinerSettings20261110Schema = z.strictObject({
  version: z.literal(PREVIOUS_GLINER_SETTINGS_VERSION),
  changelog: z.array(SettingsChangeSchema).min(1).max(5),
  enabled: z.boolean().default(true),
  model: GlinerModelSettingsSchema,
  logging: GlinerLoggingSettingsSchema.default({ level: "INFO", max_event_bytes: 4096 }),
  entity_confidence_threshold: ConfidenceSchema.default(0.8),
  overlap_policy: z.enum(["disallow", "flat", "allow"]).default("disallow"),
}).refine(v => hasOrderedUniqueChangelog(v.version, v.changelog));

const GlinerSettings20261217Schema = z.strictObject({
  version: z.literal(GLINER_SETTINGS_VERSION),
  changelog: z.array(SettingsChangeSchema).min(1).max(5),
  enabled: z.boolean().default(true),
  listener: SpacyListenerSettingsSchema,
  model: GlinerModelSettingsSchema,
  logging: GlinerLoggingSettingsSchema.default({ level: "INFO", max_event_bytes: 4096 }),
  entity_confidence_threshold: ConfidenceSchema.default(0.8),
  overlap_policy: z.enum(["disallow", "flat", "allow"]).default("disallow"),
}).refine(v => hasOrderedUniqueChangelog(v.version, v.changelog));

export const GlinerServiceSettingsSchema = z.union([
  GlinerSettings20261217Schema,
  GlinerSettings20261110Schema.transform(value => ({
    ...value,
    listener: { ...DEFAULT_GLINER_LISTENER },
  })),
  GlinerSettings20261108Schema.transform(value => ({
    ...value,
    listener: { ...DEFAULT_GLINER_LISTENER },
    entity_confidence_threshold: 0.5,
    overlap_policy: null,
  })),
]).meta({
  version: GLINER_WIRE_CONTRACT_VERSION,
  readCompatibility:
    "2026-11-10 and 2026-11-08 GLiNER configurations remain readable with standalone listener defaults.",
  changelog: [
    {
      version: GLINER_WIRE_CONTRACT_VERSION,
      change: "Add dedicated loopback listener settings and preserve historical readers.",
    },
    {
      version: PREVIOUS_GLINER_SETTINGS_VERSION,
      change: "Configure native entity confidence and overlap selection.",
    },
    {
      version: INITIAL_GLINER_API_VERSION,
      change: "Declare local GLiNER2 model selection and diagnostic bounds.",
    },
  ],
});

export type GlinerServiceSettings = z.output<typeof GlinerServiceSettingsSchema>;

const GlinerErrorCodeSchema = z.enum([
  "INVALID_REQUEST",
  "NOT_FOUND",
  "METHOD_NOT_ALLOWED",
  "BODY_TOO_LARGE",
  "HOST_FORBIDDEN",
  "ORIGIN_FORBIDDEN",
  "SERVICE_DISABLED",
  "MODEL_UNAVAILABLE",
  "INPUT_UNSUPPORTED",
  "INVALID_RESULT",
  "ANALYSIS_FAILED",
  "LOGGING_FAILED",
]);

const GLINER_ERROR_POLICIES: Record<z.infer<typeof GlinerErrorCodeSchema>, [string, boolean]> = {
  INVALID_REQUEST: ["The GLiNER request is invalid.", false],
  NOT_FOUND: ["The requested GLiNER operation does not exist.", false],
  METHOD_NOT_ALLOWED: ["The method is not accepted for this GLiNER operation.", false],
  BODY_TOO_LARGE: ["The request body is too large.", false],
  HOST_FORBIDDEN: ["The request Host header is not accepted.", false],
  ORIGIN_FORBIDDEN: ["Browser Origin requests are not accepted.", false],
  SERVICE_DISABLED: ["The GLiNER service is disabled.", false],
  MODEL_UNAVAILABLE: ["The configured GLiNER model is not available.", true],
  INPUT_UNSUPPORTED: ["The native model cannot process this input.", false],
  INVALID_RESULT: ["The native model returned an invalid result.", true],
  ANALYSIS_FAILED: ["The GLiNER operation failed.", true],
  LOGGING_FAILED: ["The GLiNER diagnostic could not be delivered.", true],
};

export const GlinerErrorDetailSchema = z.strictObject({
  code: GlinerErrorCodeSchema,
  message: z.string().min(1),
  retryable: z.boolean(),
}).refine(detail => {
  const [message, retryable] = GLINER_ERROR_POLICIES[detail.code];
  return detail.message === message && detail.retryable === retryable;
}, "GLiNER error details must match the declared safe policy");

export const GlinerErrorResultSchema = z.strictObject({
  error: GlinerErrorDetailSchema,
});

export const GlinerHealthSchema = z.strictObject({
  enabled: z.boolean(),
  status: z.enum(["loading", "ready", "disabled", "failed", "stopping"]),
  error: GlinerErrorDetailSchema.nullable(),
}).superRefine((health, ctx) => {
  if (health.enabled === (health.status === "disabled")) {
    ctx.addIssue({ code: "custom", message: "Disabled status must match enablement" });
  }
  if ((health.status === "ready") !== (health.error === null)) {
    ctx.addIssue({ code: "custom", message: "Only ready health may omit its failure" });
  }
  if (health.status === "disabled" && health.error?.code !== "SERVICE_DISABLED") {
    ctx.addIssue({ code: "custom", message: "Disabled health requires SERVICE_DISABLED" });
  }
});

export type GlinerHealth = z.infer<typeof GlinerHealthSchema>;

const EntityConfigInputSchema = z.strictObject({
  description: NonblankUtf8Schema.optional(),
  dtype: z.enum(["str", "list"]).optional(),
  threshold: ConfidenceSchema.nullable().optional(),
});

const EntityAttributeInputSchema = z.strictObject({
  labels: z.array(NonblankUtf8Schema).min(1).refine(v => new Set(v).size === v.length),
  multi_label: z.boolean().default(false),
  applies_to: z.array(NonblankUtf8Schema).min(1).optional(),
});

const ClassificationTaskInputSchema = z.strictObject({
  task: NonblankUtf8Schema,
  labels: z.union([
    z.array(NonblankUtf8Schema).min(1).refine(v => new Set(v).size === v.length),
    z.record(NonblankUtf8Schema, NonblankUtf8Schema).refine(v => Object.keys(v).length > 0),
  ]),
  multi_label: z.boolean().default(false),
  cls_threshold: ConfidenceSchema.optional(),
});

const StructureFieldInputSchema = z.strictObject({
  name: NonblankUtf8Schema,
  dtype: z.enum(["str", "list"]).default("list"),
  description: NonblankUtf8Schema.optional(),
  threshold: ConfidenceSchema.optional(),
  choices: z.array(NonblankUtf8Schema).min(1).refine(v => new Set(v).size === v.length).optional(),
  cardinality: z.enum(["optional_one", "required_one", "zero_or_more", "one_or_more"]).optional(),
  exclusive: z.boolean().default(false),
});

const StructureInputSchema = z.strictObject({
  fields: z.array(StructureFieldInputSchema).min(1),
  mode: z.enum(["natural", "strict"]).optional(),
  anchor: NonblankUtf8Schema.optional(),
  occurrence_policy: z.enum(["all", "first", "error_on_ambiguous", "latent_all"]).optional(),
});

export const GlinerAnalysisSchemaInputSchema = z.strictObject({
  entities: z.union([
    z.array(NonblankUtf8Schema).min(1).refine(v => new Set(v).size === v.length),
    z.record(NonblankUtf8Schema, z.union([NonblankUtf8Schema, EntityConfigInputSchema]))
      .refine(v => Object.keys(v).length > 0),
  ]).optional(),
  entity_attributes: z.record(NonblankUtf8Schema, EntityAttributeInputSchema).optional(),
  classifications: z.array(ClassificationTaskInputSchema).min(1).optional(),
  structures: z.record(NonblankUtf8Schema, StructureInputSchema)
    .refine(v => Object.keys(v).length > 0).optional(),
  relations: z.union([
    z.array(NonblankUtf8Schema).min(1).refine(v => new Set(v).size === v.length),
    z.record(NonblankUtf8Schema, z.strictObject({ description: NonblankUtf8Schema.optional() }))
      .refine(v => Object.keys(v).length > 0),
  ]).optional(),
}).superRefine((schema, ctx) => {
  const hasAnySection = schema.entities !== undefined
    || schema.classifications !== undefined
    || schema.structures !== undefined
    || schema.relations !== undefined;
  if (!hasAnySection) {
    ctx.addIssue({ code: "custom", message: "Analysis schema requires at least one task section" });
  }
  const relationNames = schema.relations === undefined
    ? []
    : Array.isArray(schema.relations) ? schema.relations : Object.keys(schema.relations);
  const rootNames = [
    ...Object.keys(schema.structures ?? {}),
    ...(schema.classifications?.map(task => task.task) ?? []),
    ...relationNames,
  ];
  if (
    new Set(rootNames).size !== rootNames.length
    || rootNames.some(name => name === "entities" || name === "relation_extraction")
  ) {
    ctx.addIssue({ code: "custom", message: "Native task names must be distinct and unreserved" });
  }
  for (const structure of Object.values(schema.structures ?? {})) {
    const fieldNames = structure.fields.map(field => field.name);
    if (new Set(fieldNames).size !== fieldNames.length) {
      ctx.addIssue({ code: "custom", message: "Structure fields must be distinct" });
    }
    if (
      structure.mode !== undefined
      && fieldNames.some(name => name === "confidence" || name === "label" || name === "text")
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Record fields must not collide with native metadata",
      });
    }
  }
});

export const GlinerAnalyzeRequestSchema = z.strictObject({
  text: NonblankUtf8Schema,
  schema: GlinerAnalysisSchemaInputSchema,
  include_confidence: z.boolean().default(false),
  include_spans: z.boolean().default(false),
});

export type GlinerAnalyzeRequest = z.infer<typeof GlinerAnalyzeRequestSchema>;

export const GlinerAnalyzeResultSchema = z.strictObject({
  result: z.record(z.string(), z.unknown()),
});

export type GlinerAnalyzeResult = z.infer<typeof GlinerAnalyzeResultSchema>;

function asPlainObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Native evidence must be an object");
  }
  return value as Record<string, unknown>;
}

function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("Native evidence must be a list");
  }
  return value;
}

function validateLeaf(
  value: unknown,
  request: GlinerAnalyzeRequest,
  sourcePoints: readonly string[],
  choice = false,
): { text: string; span: [number, number] | null } {
  const spans = request.include_spans && (
    !choice || (
      typeof value === "object" && value !== null && !Array.isArray(value)
      && ("start" in value || "end" in value)
    )
  );
  if (spans) {
    const parsed = request.include_confidence
      ? z.strictObject({
          text: NonblankUtf8Schema,
          start: z.int().nonnegative(),
          end: z.int().positive(),
          confidence: ConfidenceSchema,
        }).parse(value)
      : z.strictObject({
          text: NonblankUtf8Schema,
          start: z.int().nonnegative(),
          end: z.int().positive(),
        }).parse(value);
    if (
      parsed.start >= parsed.end
      || parsed.end > sourcePoints.length
      || sliceCodepoints(sourcePoints, parsed.start, parsed.end) !== parsed.text
    ) {
      throw new Error("Native evidence must reproduce its global source span");
    }
    return { text: parsed.text, span: [parsed.start, parsed.end] };
  }
  const text = request.include_confidence
    ? z.strictObject({ text: NonblankUtf8Schema, confidence: ConfidenceSchema }).parse(value).text
    : NonblankUtf8Schema.parse(value);
  if (!choice && !request.text.includes(text)) {
    throw new Error("Native source-backed evidence must occur verbatim in the input");
  }
  return { text, span: null };
}

function validateSelections(
  value: unknown,
  labels: ReadonlySet<string>,
  multiLabel: boolean,
  includeConfidence: boolean,
): void {
  const values = value === null ? [] : Array.isArray(value) ? value : [value];
  if (!multiLabel && values.length > 1) {
    throw new Error("Single-label tasks cannot return multiple selections");
  }
  const selected = values.map(item =>
    includeConfidence
      ? z.strictObject({ label: NonblankUtf8Schema, confidence: ConfidenceSchema }).parse(item).label
      : NonblankUtf8Schema.parse(item),
  );
  if (new Set(selected).size !== selected.length || selected.some(label => !labels.has(label))) {
    throw new Error("Native selections must be distinct offered labels");
  }
}

export function validateGlinerAnalysisResults(
  raw: unknown,
  request: GlinerAnalyzeRequest,
): GlinerAnalyzeResult {
  const wrapped = GlinerAnalyzeResultSchema.parse({ result: raw });
  const native = wrapped.result;
  const schema = request.schema;
  const expected = new Set<string>([
    ...Object.keys(schema.structures ?? {}),
    ...(schema.classifications?.map(task => task.task) ?? []),
  ]);
  if (schema.entities !== undefined) expected.add("entities");
  if (schema.relations !== undefined) expected.add("relation_extraction");
  const optional = new Set(
    Object.entries(schema.structures ?? {})
      .filter(([, structure]) => structure.mode !== undefined)
      .map(([name]) => name),
  );
  for (const key of Object.keys(native)) {
    if (!expected.has(key)) throw new Error("Unexpected native task key");
  }
  for (const key of expected) {
    if (!optional.has(key) && !Object.hasOwn(native, key)) {
      throw new Error("Missing required native task key");
    }
  }
  const sourcePoints = toCodepoints(request.text);

  if (schema.entities !== undefined) {
    const offeredNames = Array.isArray(schema.entities)
      ? schema.entities
      : Object.keys(schema.entities);
    const offeredSet = new Set(offeredNames);
    const entities = asPlainObject(native.entities);
    for (const [label, prediction] of Object.entries(entities)) {
      if (!offeredSet.has(label)) throw new Error("Unoffered entity label");
      const config = Array.isArray(schema.entities) ? undefined : schema.entities[label];
      const scalar = typeof config === "object" && config !== undefined && config.dtype === "str";
      const values = scalar
        ? (prediction === null || prediction === "" ? [] : [prediction])
        : asArray(prediction);
      const attributes = Object.entries(schema.entity_attributes ?? {}).filter(
        ([, group]) => group.applies_to === undefined || group.applies_to.includes(label),
      );
      const seenSpans = new Set<string>();
      for (const itemValue of values) {
        let leafValue: unknown = itemValue;
        if (attributes.length > 0) {
          const itemObj = asPlainObject(itemValue);
          const leafKeys = new Set<string>(["text"]);
          if (request.include_confidence) leafKeys.add("confidence");
          if (request.include_spans) {
            leafKeys.add("start");
            leafKeys.add("end");
          }
          const expectedKeys = new Set([...leafKeys, ...attributes.map(([name]) => name)]);
          if (
            Object.keys(itemObj).length !== expectedKeys.size
            || Object.keys(itemObj).some(key => !expectedKeys.has(key))
          ) {
            throw new Error("Native mentions must retain declared attributes");
          }
          leafValue = !request.include_confidence && !request.include_spans
            ? itemObj.text
            : Object.fromEntries(Object.entries(itemObj).filter(([key]) => leafKeys.has(key)));
          for (const [attrName, group] of attributes) {
            validateSelections(itemObj[attrName], new Set(group.labels), group.multi_label, true);
          }
        }
        const { span } = validateLeaf(leafValue, request, sourcePoints);
        if (span !== null) {
          const key = `${span[0]}:${span[1]}`;
          if (seenSpans.has(key)) throw new Error("Duplicate native entity span");
          seenSpans.add(key);
        }
      }
    }
  }

  for (const task of schema.classifications ?? []) {
    const offered = new Set(Array.isArray(task.labels) ? task.labels : Object.keys(task.labels));
    validateSelections(native[task.task], offered, task.multi_label, request.include_confidence);
  }

  for (const [name, structure] of Object.entries(schema.structures ?? {})) {
    if (!Object.hasOwn(native, name)) continue;
    const fields = new Map(structure.fields.map(field => [field.name, field]));
    const seenRecords = new Set<string>();
    const exclusiveSpans = new Set<string>();
    const boundSpans = new Set<string>();
    for (const rawRecord of asArray(native[name])) {
      const record = asPlainObject(rawRecord);
      const hasAggregateConfidence = structure.mode !== undefined && Object.hasOwn(record, "confidence");
      const expectedKeys = new Set([
        ...fields.keys(),
        ...(hasAggregateConfidence ? ["confidence"] : []),
      ]);
      if (
        Object.keys(record).length !== expectedKeys.size
        || Object.keys(record).some(key => !expectedKeys.has(key))
      ) {
        throw new Error("Native records must retain exactly the requested fields");
      }
      if (hasAggregateConfidence) {
        ConfidenceSchema.parse(record.confidence);
      }
      const recordParts: string[] = [];
      let hasSpans = false;
      for (const [fieldName, field] of fields.entries()) {
        let cardinality = structure.mode !== undefined ? field.cardinality : undefined;
        if (
          cardinality === undefined
          && structure.mode === "natural"
          && fieldName === structure.anchor
        ) {
          cardinality = "required_one";
        }
        const scalar = cardinality !== undefined
          ? cardinality === "optional_one" || cardinality === "required_one"
          : field.dtype === "str";
        const required = cardinality === "required_one" || cardinality === "one_or_more";
        const prediction = record[fieldName];
        const values = scalar
          ? (prediction === null || prediction === "" ? [] : [prediction])
          : asArray(prediction);
        if (required && values.length === 0) {
          throw new Error("Required native record fields cannot be absent");
        }
        const seenFieldItems = new Set<string>();
        for (const item of values) {
          const { text, span } = validateLeaf(
            item,
            request,
            sourcePoints,
            field.choices !== undefined,
          );
          if (field.choices !== undefined && !field.choices.includes(text)) {
            throw new Error("Native choices must belong to the requested field");
          }
          const identity = span !== null && field.choices === undefined
            ? `span:${span[0]}:${span[1]}`
            : `text:${text}`;
          if (field.choices !== undefined && seenFieldItems.has(identity)) {
            throw new Error("Native choice selections must be distinct");
          }
          if (span !== null) {
            hasSpans = true;
            const spanKey = `${span[0]}:${span[1]}`;
            if (structure.mode !== undefined && field.choices === undefined) {
              if (exclusiveSpans.has(spanKey) || (field.exclusive && boundSpans.has(spanKey))) {
                throw new Error("Exclusive native spans cannot bind more than once");
              }
              boundSpans.add(spanKey);
              if (field.exclusive) exclusiveSpans.add(spanKey);
            }
            if (seenFieldItems.has(identity)) {
              throw new Error("Native field occurrences must be distinct");
            }
          }
          seenFieldItems.add(identity);
        }
        recordParts.push(`${fieldName}=[${[...seenFieldItems].sort().join(",")}]`);
      }
      const recordKey = recordParts.join(";");
      if (hasSpans && seenRecords.has(recordKey)) {
        throw new Error("Native records must be distinct");
      }
      if (hasSpans) seenRecords.add(recordKey);
    }
  }

  if (schema.relations !== undefined) {
    const offeredRelations = new Set(
      Array.isArray(schema.relations) ? schema.relations : Object.keys(schema.relations),
    );
    const relations = asPlainObject(native.relation_extraction);
    if (
      Object.keys(relations).length !== offeredRelations.size
      || Object.keys(relations).some(key => !offeredRelations.has(key))
    ) {
      throw new Error("Native relations must retain the requested relation types");
    }
    for (const predictions of Object.values(relations)) {
      const seenPairs = new Set<string>();
      for (const rawRel of asArray(predictions)) {
        const relation = asPlainObject(rawRel);
        const hasConfidence = Object.hasOwn(relation, "confidence");
        const expectedKeys = new Set(["head", "tail", ...(hasConfidence ? ["confidence"] : [])]);
        if (
          Object.keys(relation).length !== expectedKeys.size
          || Object.keys(relation).some(key => !expectedKeys.has(key))
        ) {
          throw new Error("Native relations require head and tail");
        }
        if (hasConfidence) ConfidenceSchema.parse(relation.confidence);
        const head = validateLeaf(relation.head, request, sourcePoints);
        const tail = validateLeaf(relation.tail, request, sourcePoints);
        if (head.span !== null && tail.span !== null) {
          const pairKey = `${head.span[0]}:${head.span[1]}->${tail.span[0]}:${tail.span[1]}`;
          if (seenPairs.has(pairKey)) throw new Error("Native relations must be distinct");
          seenPairs.add(pairKey);
        }
      }
    }
  }

  return wrapped;
}

const GlinerServiceEventDataSchema = z.strictObject({
  status: z.enum(["starting", "disabled", "ready", "stopped", "failed"]),
  enabled: z.boolean(),
  error_code: z.enum([
    "MODEL_UNAVAILABLE",
    "STARTUP_FAILED",
    "SHUTDOWN_FAILED",
    "LOGGING_FAILED",
  ]).nullable().optional(),
}).refine(
  data => (data.status === "failed") === (data.error_code !== undefined && data.error_code !== null),
);

const GlinerRequestEventDataSchema = z.strictObject({
  operation: z.literal("analyze-text-gliner"),
  status: z.enum(["complete", "failed"]),
  error_code: GlinerErrorCodeSchema.nullable().optional(),
}).refine(
  data => (data.status === "failed") === (data.error_code !== undefined && data.error_code !== null),
);

export const GlinerCloudEventSchema = CloudEventSchema.superRefine((event, ctx) => {
  if (event.source !== GLINER_EVENT_SOURCE) {
    ctx.addIssue({ code: "custom", message: "Unexpected GLiNER CloudEvent source" });
    return;
  }
  const carrier = event.tracestate !== undefined
    ? { traceparent: event.traceparent, tracestate: event.tracestate }
    : { traceparent: event.traceparent };
  const trace = readTraceContext(carrier);
  if (trace === undefined || trace.traceState !== event.tracestate) {
    ctx.addIssue({ code: "custom", message: "Invalid canonical W3C trace context" });
    return;
  }
  if (event.type.startsWith("gliner.service.")) {
    const parsed = GlinerServiceEventDataSchema.safeParse(event.data);
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", message: "Invalid GLiNER service event data" });
      return;
    }
    const expected = {
      starting: "gliner.service.started",
      disabled: "gliner.service.started",
      ready: "gliner.service.ready",
      stopped: "gliner.service.stopped",
      failed: "gliner.service.failed",
    }[parsed.data.status];
    if (event.type !== expected) {
      ctx.addIssue({ code: "custom", message: "Mismatched GLiNER service event type" });
    }
  } else if (event.type.startsWith("gliner.request.")) {
    const parsed = GlinerRequestEventDataSchema.safeParse(event.data);
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", message: "Invalid GLiNER request event data" });
      return;
    }
    const expected = parsed.data.status === "complete"
      ? "gliner.request.completed"
      : "gliner.request.failed";
    if (event.type !== expected) {
      ctx.addIssue({ code: "custom", message: "Mismatched GLiNER request event type" });
    }
  } else {
    ctx.addIssue({ code: "custom", message: "Unrecognized GLiNER event type" });
  }
}).refine(event => isNonblankUtf8(event.id));
