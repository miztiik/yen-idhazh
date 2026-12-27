/** Which settings, HTTP payloads, and stderr CloudEvents belong to the spaCy API? */
import { CloudEventSchema } from "@idhazh/common-contracts/schemas/cloud-event";
import { readTraceContext } from "@idhazh/common-contracts/propagate-trace-context";
import { z } from "zod";
import { isNonblankUtf8 } from "../codepoints";
import { NonblankUtf8Schema } from "./validation.schema";

export const SPACY_WIRE_CONTRACT_VERSION = "2026-12-27" as const;
export const SPACY_SETTINGS_PATH = "config/text-analysis/settings.json" as const;
export const SPACY_ANALYZE_PATH = "/api/2026-11-08/run-ner-spacy" as const;
export const SPACY_HEALTH_PATH = "/api/2026-11-08/get-spacy-health" as const;
export const SPACY_EVENT_SOURCE = "/services/text-analysis" as const;

export const SPACY_FEATURES = [
  "entities",
  "sentences",
  "relations",
  "noun_phrases",
  "document_metrics",
  "named_entities",
  "important_terms",
] as const;

export type SpacyFeatureName = (typeof SPACY_FEATURES)[number];

const SpacyFeatureSchema = z.enum(SPACY_FEATURES);
const SpacyProfileSchema = z.enum(["sm", "md", "lg"]);
const SpacyLanguageSchema = z.enum(["en", "zh", "ta"]);
const LEGACY_SPACY_SETTINGS_VERSIONS = new Set([
  "2026-11-07",
  "2026-11-08",
  "2026-11-09",
  "2026-12-25",
]);
const SpacySettingsVersionSchema = z.enum([
  "2026-11-07",
  "2026-11-08",
  "2026-11-09",
  "2026-12-25",
  SPACY_WIRE_CONTRACT_VERSION,
]);

function retireLegacyLinguisticFeature(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }
  const settings = value as Record<string, unknown>;
  if (
    typeof settings.version !== "string"
    || !LEGACY_SPACY_SETTINGS_VERSIONS.has(settings.version)
  ) {
    return value;
  }
  const retire = (sequence: unknown): unknown =>
    Array.isArray(sequence)
      ? sequence.filter(item => item !== "linguistic_tokens")
      : sequence;
  const migrated: Record<string, unknown> = {
    ...settings,
    default_features: retire(settings.default_features),
    allowed_features: retire(settings.allowed_features),
  };
  if (typeof settings.languages === "object"
    && settings.languages !== null
    && !Array.isArray(settings.languages)) {
    migrated.languages = Object.fromEntries(
      Object.entries(settings.languages).map(([language, raw]) => {
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
          return [language, raw];
        }
        const capability = raw as Record<string, unknown>;
        return [
          language,
          {
            ...capability,
            default_features: retire(capability.default_features),
            supported_features: retire(capability.supported_features),
          },
        ];
      }),
    );
  }
  return migrated;
}

export const SpacyListenerSettingsSchema = z.strictObject({
  host: z.literal("127.0.0.1"),
  port: z.int().min(1).max(65535),
  max_body_bytes: z.int().positive(),
  body_read_timeout_ms: z.int().positive(),
  shutdown_timeout_ms: z.int().positive(),
});

const SpacyModelProfileSettingsSchema = z.strictObject({
  package: z.string().regex(/^(?:en|zh)_core_web_(?:sm|md|lg)$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  url: z.string().min(1),
}).refine(value => {
  const expected =
    `https://github.com/explosion/spacy-models/releases/download/`
    + `${value.package}-${value.version}/${value.package}-${value.version}-py3-none-any.whl`;
  return value.url === expected;
}, "Model URL must match the committed HTTPS wheel destination");

const SpacyLanguageSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  default_profile: SpacyProfileSchema.nullable(),
  supported_features: z.array(SpacyFeatureSchema),
  profiles: z.partialRecord(SpacyProfileSchema, SpacyModelProfileSettingsSchema),
  default_features: z.array(SpacyFeatureSchema).optional(),
}).superRefine((value, ctx) => {
  if (new Set(value.supported_features).size !== value.supported_features.length) {
    ctx.addIssue({ code: "custom", message: "supported_features must be distinct" });
  }
  if (
    value.default_features !== undefined
    && (
      value.default_features.length === 0
      || new Set(value.default_features).size !== value.default_features.length
    )
  ) {
    ctx.addIssue({ code: "custom", message: "default_features must be nonempty and distinct" });
  }
  if (value.enabled) {
    if (value.default_profile === null || value.profiles[value.default_profile] === undefined) {
      ctx.addIssue({ code: "custom", message: "Enabled languages require a default profile" });
    }
    if (
      value.profiles.sm === undefined
      || value.profiles.md === undefined
      || value.profiles.lg === undefined
    ) {
      ctx.addIssue({ code: "custom", message: "Enabled languages require sm, md and lg profiles" });
    }
  } else if (
    value.default_profile !== null
    || value.supported_features.length > 0
    || Object.keys(value.profiles).length > 0
    || value.default_features !== undefined
  ) {
    ctx.addIssue({ code: "custom", message: "Disabled languages must not declare capabilities" });
  }
});

const RelationOverrideSchema = z.strictObject({
  action_pos: z.array(z.string().min(1)).min(1).optional(),
  actor_dependencies: z.array(z.string().min(1)).min(1).optional(),
  agent_dependency: z.string().min(1).optional(),
  agent_object_dependency: z.string().min(1).optional(),
  object_dependencies: z.array(z.string().min(1)).min(1).optional(),
  conjunction_dependency: z.string().min(1).optional(),
  time_entity_labels: z.array(z.string().min(1)).min(1).optional(),
  place_entity_labels: z.array(z.string().min(1)).min(1).optional(),
});

const RelationRulesSchema = z.strictObject({
  action_pos: z.array(z.string().min(1)).min(1),
  actor_dependencies: z.array(z.string().min(1)).min(1),
  agent_dependency: z.string().min(1),
  agent_object_dependency: z.string().min(1),
  object_dependencies: z.array(z.string().min(1)).min(1),
  conjunction_dependency: z.string().min(1),
  time_entity_labels: z.array(z.string().min(1)).min(1),
  place_entity_labels: z.array(z.string().min(1)).min(1),
  language_overrides: z.partialRecord(z.enum(["en", "zh"]), RelationOverrideSchema),
});

const NamedEntitiesSettingsSchema = z.strictObject({
  ignore_case: z.boolean().default(true),
  label_map: z.record(NonblankUtf8Schema, NonblankUtf8Schema).default({
    PERSON: "person",
    ORG: "organization",
    GPE: "location",
    LOC: "location",
  }),
});

const ImportantTermsSettingsSchema = z.strictObject({
  max_results: z.int().nonnegative().default(25),
  max_phrase_words: z.int().min(1).default(3),
  deduplication_threshold: z.number().finite().min(0).max(1).default(0.9),
  deduplication_method: z.enum(["seqm", "jaro", "levs"]).default("seqm"),
  window_size: z.int().min(1).default(1),
  stopwords: z.array(NonblankUtf8Schema).min(1).nullable().default(null),
});

const SpacyServiceSettingsShape = z.strictObject({
  version: SpacySettingsVersionSchema,
  changelog: z.array(z.strictObject({
    version: SpacySettingsVersionSchema,
    change: z.string().min(1),
  })).min(1).max(5),
  enabled: z.boolean().default(true),
  listener: SpacyListenerSettingsSchema,
  max_concurrent_requests: z.int().min(1).max(2),
  spacy_version: z.string().regex(/^(>=)?\d+\.\d+\.\d+$/),
  default_features: z.array(SpacyFeatureSchema).min(1),
  allowed_features: z.array(SpacyFeatureSchema).min(1),
  languages: z.strictObject({
    en: SpacyLanguageSettingsSchema,
    zh: SpacyLanguageSettingsSchema,
    ta: SpacyLanguageSettingsSchema,
  }),
  relation_rules: RelationRulesSchema,
  named_entities: NamedEntitiesSettingsSchema.default({
    ignore_case: true,
    label_map: { PERSON: "person", ORG: "organization", GPE: "location", LOC: "location" },
  }),
  important_terms: ImportantTermsSettingsSchema.default({
    max_results: 25,
    max_phrase_words: 3,
    deduplication_threshold: 0.9,
    deduplication_method: "seqm",
    window_size: 1,
    stopwords: null,
  }),
  logging: z.strictObject({
    level: z.enum(["INFO", "WARNING", "ERROR"]),
    max_event_bytes: z.int().positive(),
  }),
}).superRefine((value, ctx) => {
  const versions = value.changelog.map(entry => entry.version);
  if (versions[0] !== value.version || new Set(versions).size !== versions.length) {
    ctx.addIssue({ code: "custom", message: "Invalid spaCy settings changelog" });
  }
  if (!value.languages.en.enabled || !value.languages.zh.enabled || value.languages.ta.enabled) {
    ctx.addIssue({ code: "custom", message: "Expected en/zh enabled and ta disabled" });
  }
});

export const SpacyServiceSettingsSchema = z.preprocess(
  retireLegacyLinguisticFeature,
  SpacyServiceSettingsShape,
).meta({
  version: SPACY_WIRE_CONTRACT_VERSION,
  readCompatibility:
    "Supports 2026-11-07, 2026-11-08, 2026-11-09, 2026-12-25, and 2026-12-27 spaCy settings files.",
  changelog: [
    {
      version: SPACY_WIRE_CONTRACT_VERSION,
      change: "Retire orphan linguistic-token extraction.",
    },
    {
      version: "2026-12-25",
      change: "Accept a minimum spaCy version.",
    },
    {
      version: "2026-12-17",
      change: "Validate spaCy settings, HTTP payloads, and stderr CloudEvents in TypeScript.",
    },
  ],
});

export type SpacyServiceSettings = z.infer<typeof SpacyServiceSettingsSchema>;

const SpacyErrorCodeSchema = z.enum([
  "INVALID_REQUEST",
  "BODY_TOO_LARGE",
  "HOST_FORBIDDEN",
  "ORIGIN_FORBIDDEN",
  "SERVICE_DISABLED",
  "BUSY",
  "LANGUAGE_UNAVAILABLE",
  "UNSUPPORTED_MODEL_PROFILE",
  "UNSUPPORTED_FEATURE",
  "MODEL_UNAVAILABLE",
  "FEATURE_UNAVAILABLE",
  "FEATURE_FAILED",
  "ANALYSIS_FAILED",
]);

export const SpacyErrorDetailSchema = z.strictObject({
  code: SpacyErrorCodeSchema,
  message: z.string().min(1),
  retryable: z.boolean(),
  feature: SpacyFeatureSchema.nullable(),
});

export const SpacyErrorResultSchema = z.strictObject({
  error: SpacyErrorDetailSchema,
});

export const SpacyHealthSchema = z.strictObject({
  enabled: z.boolean(),
  status: z.enum(["ready", "disabled", "failed", "stopping"]),
  active_requests: z.int().nonnegative(),
  max_concurrent_requests: z.int().min(1).max(2),
  pool_ready: z.boolean(),
  spacy_version: z.string().min(1),
  default_features: z.array(SpacyFeatureSchema),
  allowed_features: z.array(SpacyFeatureSchema),
  languages: z.array(z.strictObject({
    language: SpacyLanguageSchema,
    enabled: z.boolean(),
    default_profile: SpacyProfileSchema.nullable(),
    supported_features: z.array(SpacyFeatureSchema),
    default_features: z.array(SpacyFeatureSchema),
    important_terms_limit: z.int().nonnegative().nullable(),
    profiles: z.array(z.strictObject({
      profile: SpacyProfileSchema,
      package: z.string().min(1),
      model_version: z.string().min(1),
    })),
  })),
}).superRefine((value, ctx) => {
  if (value.active_requests > value.max_concurrent_requests) {
    ctx.addIssue({ code: "custom", message: "Active requests exceed capacity" });
  }
  if (value.status === "ready" && (!value.enabled || !value.pool_ready)) {
    ctx.addIssue({ code: "custom", message: "Ready health requires an enabled ready pool" });
  }
});

export type SpacyHealth = z.infer<typeof SpacyHealthSchema>;

export const SpacyAnalyzeRequestSchema = z.strictObject({
  text: NonblankUtf8Schema,
  language: SpacyLanguageSchema,
  model_profile: SpacyProfileSchema.optional(),
  features: z.array(SpacyFeatureSchema).min(1).optional(),
}).refine(
  value => value.features === undefined || new Set(value.features).size === value.features.length,
  "features must be distinct",
);

export type SpacyAnalyzeRequest = z.infer<typeof SpacyAnalyzeRequestSchema>;

const EvidenceSpanSchema = z.strictObject({
  text: z.string().min(1),
  start_char: z.int().nonnegative(),
  end_char: z.int().positive(),
  sentence_index: z.int().nonnegative(),
}).refine(span => span.end_char > span.start_char, "Span offsets must be forward");

const FeatureResultSchema = z.strictObject({
  feature: SpacyFeatureSchema,
  status: z.enum(["complete", "failed"]),
  data: z.record(z.string(), z.unknown()).nullable(),
  error: SpacyErrorDetailSchema.nullable(),
}).superRefine((item, ctx) => {
  if (item.status === "complete") {
    if (item.data === null || item.error !== null) {
      ctx.addIssue({ code: "custom", message: "Complete feature requires data and null error" });
    }
  } else if (
    item.data !== null
    || item.error === null
    || item.error.feature !== item.feature
    || !["FEATURE_UNAVAILABLE", "FEATURE_FAILED"].includes(item.error.code)
  ) {
    ctx.addIssue({ code: "custom", message: "Failed feature requires matching feature error" });
  }
});

export const SpacyAnalysisResultSchema = z.strictObject({
  status: z.enum(["complete", "partial", "failed"]),
  language: z.enum(["en", "zh"]),
  model: z.strictObject({
    profile: SpacyProfileSchema,
    package: z.string().min(1),
    model_version: z.string().min(1),
    spacy_version: z.string().min(1),
  }),
  features: z.array(FeatureResultSchema).min(1),
}).superRefine((value, ctx) => {
  const names = value.features.map(item => item.feature);
  if (new Set(names).size !== names.length) {
    ctx.addIssue({ code: "custom", message: "Duplicate feature result" });
  }
  const complete = value.features.filter(item => item.status === "complete").length;
  const expected = complete === value.features.length
    ? "complete"
    : complete === 0 ? "failed" : "partial";
  if (value.status !== expected) {
    ctx.addIssue({ code: "custom", message: "Aggregate status mismatch" });
  }
  for (const item of value.features) {
    if (item.status !== "complete" || item.data === null) continue;
    if (item.feature === "sentences") {
      z.strictObject({ sentences: z.array(EvidenceSpanSchema) }).parse(item.data);
    } else if (item.feature === "noun_phrases") {
      z.strictObject({ phrases: z.array(EvidenceSpanSchema) }).parse(item.data);
    } else if (item.feature === "entities") {
      z.strictObject({
        mentions: z.array(EvidenceSpanSchema.extend({ label: z.string().min(1) })),
      }).parse(item.data);
    } else if (item.feature === "named_entities") {
      z.strictObject({
        entities: z.array(z.strictObject({
          text: NonblankUtf8Schema,
          type: NonblankUtf8Schema,
          occurrences: z.array(EvidenceSpanSchema).min(1),
        }).refine(e => e.text === e.occurrences[0]?.text)),
      }).parse(item.data);
    } else if (item.feature === "important_terms") {
      z.strictObject({
        terms: z.array(z.strictObject({
          text: NonblankUtf8Schema,
          score: z.number().finite().nonnegative(),
          occurrences: z.array(EvidenceSpanSchema).min(1),
        }).refine(t => t.text === t.occurrences[0]?.text)),
      }).parse(item.data);
    } else if (item.feature === "relations") {
      z.strictObject({
        relations: z.array(z.strictObject({
          sentence_index: z.int().nonnegative(),
          action: EvidenceSpanSchema,
          actors: z.array(EvidenceSpanSchema).min(1),
          objects: z.array(EvidenceSpanSchema),
          times: z.array(EvidenceSpanSchema),
          places: z.array(EvidenceSpanSchema),
        })),
      }).parse(item.data);
    } else if (item.feature === "document_metrics") {
      z.strictObject({
        codepoint_count: z.int().nonnegative(),
        utf8_byte_count: z.int().nonnegative(),
        token_count: z.int().nonnegative(),
        sentence_count: z.int().nonnegative(),
        entity_count: z.int().nonnegative(),
        relation_count: z.int().nonnegative().nullable(),
      }).parse(item.data);
    }
  }
});

const SpacyServiceEventDataSchema = z.strictObject({
  level: z.enum(["INFO", "ERROR"]),
  enabled: z.boolean(),
  status: z.enum(["starting", "ready", "disabled", "failed", "stopping", "stopped"]),
  active_requests: z.int().nonnegative(),
  max_concurrent_requests: z.int().min(1).max(2),
  pool_ready: z.boolean(),
  error_code: z.enum([
    "ANALYSIS_FAILED",
    "INVALID_SERVER_SETTINGS",
    "LISTENER_BIND_FAILED",
    "LOGGING_FAILED",
    "STARTUP_FAILED",
    "SHUTDOWN_FAILED",
  ]).optional(),
}).refine(
  data => (data.status === "failed") === (data.error_code !== undefined)
    && data.active_requests <= data.max_concurrent_requests,
);

const SpacyRequestEventDataSchema = z.strictObject({
  level: z.enum(["INFO", "ERROR"]),
  language: SpacyLanguageSchema.optional(),
  model_profile: SpacyProfileSchema.optional(),
  package: z.string().min(1).optional(),
  model_version: z.string().min(1).optional(),
  spacy_version: z.string().min(1).optional(),
  requested_features: z.array(SpacyFeatureSchema),
  feature_statuses: z.array(z.strictObject({
    feature: SpacyFeatureSchema,
    status: z.enum(["complete", "failed"]),
    error_code: z.enum(["FEATURE_UNAVAILABLE", "FEATURE_FAILED"]).nullable(),
  }).refine(item => (item.status === "failed") === (item.error_code !== null))),
  active_requests: z.int().nonnegative(),
  max_concurrent_requests: z.int().min(1).max(2),
  model_load_ms: z.number().finite().nonnegative(),
  analysis_ms: z.number().finite().nonnegative(),
  total_ms: z.number().finite().nonnegative(),
  result_status: z.enum(["complete", "partial", "failed"]),
  error_code: SpacyErrorCodeSchema.optional(),
}).refine(
  data => (data.result_status === "complete") === (data.error_code === undefined)
    && data.active_requests <= data.max_concurrent_requests,
);

export const SpacyCloudEventSchema = CloudEventSchema.superRefine((event, ctx) => {
  if (event.source !== SPACY_EVENT_SOURCE) {
    ctx.addIssue({ code: "custom", message: "Unexpected spaCy CloudEvent source" });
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
  if (event.type.startsWith("text-analysis.service.")) {
    const parsed = SpacyServiceEventDataSchema.safeParse(event.data);
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", message: "Invalid spaCy service event data" });
      return;
    }
    const expected = {
      starting: "text-analysis.service.started",
      disabled: "text-analysis.service.started",
      ready: "text-analysis.service.ready",
      stopping: "text-analysis.service.stopped",
      stopped: "text-analysis.service.stopped",
      failed: "text-analysis.service.failed",
    }[parsed.data.status];
    if (event.type !== expected) {
      ctx.addIssue({ code: "custom", message: "Mismatched spaCy service event type" });
    }
  } else if (event.type.startsWith("text-analysis.request.")) {
    const parsed = SpacyRequestEventDataSchema.safeParse(event.data);
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", message: "Invalid spaCy request event data" });
      return;
    }
    const expected = {
      complete: "text-analysis.request.completed",
      partial: "text-analysis.request.partial",
      failed: "text-analysis.request.failed",
    }[parsed.data.result_status];
    if (event.type !== expected) {
      ctx.addIssue({ code: "custom", message: "Mismatched spaCy request event type" });
    }
  } else {
    ctx.addIssue({ code: "custom", message: "Unrecognized spaCy event type" });
  }
}).refine(event => isNonblankUtf8(event.id));
