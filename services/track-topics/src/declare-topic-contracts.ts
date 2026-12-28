/** Which payloads cross the track-topics API, and what does a saved topic map hold? */
import { FitReasonSchema, type FitReason } from "@idhazh/common-contracts";
import { z } from "zod";

export const TRACK_TOPICS_VERSION = "2026-12-27" as const;

const meta = {
  version: TRACK_TOPICS_VERSION,
  readCompatibility: "current_only; the API and its callers change together, and a saved map of another version is refitted; "
    + "a 2026-12-25 map is still read for its names and digests; an older map's events read as unexplained",
  changelog: [
    { version: TRACK_TOPICS_VERSION, change: "Explain multi-report events: add explain-event, each event's why and how and the explain prompt's digest." },
    { version: TRACK_TOPICS_VERSION, change: "Key topics, events and story clusters by the lasting IDs of the stored tree; replace label-topic with suggest-topic-names and record whether each topic name passed its checks." },
    { version: "2026-12-25", change: "Carry topics, names and digests from the saved map between full fits, and write a briefing." },
    { version: "2026-12-24", change: "Name topics from their topic sentences and measure topic quality against targets." },
    { version: "2026-12-23", change: "Declare topic maps, topic names, event digests and story assignment." },
  ],
};

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/);
const Id = z.string().min(1).max(160);
const Count = z.int().nonnegative();
const Ratio = z.number().min(0).max(1);
const Vector = z.array(z.number().finite()).length(768);
const version = z.literal(TRACK_TOPICS_VERSION);

export const StorySchema = z.strictObject({
  story_id: Id,
  date: Day,
  published_at: Instant.nullable(),
  source_id: z.string().min(1),
  source_name: z.string().min(1),
  title: z.string().min(1).max(500),
  summary: z.string().min(1).max(20_000),
  url: z.string().min(1).max(4096),
  same_story_as: Id.nullable(),
  ran_earlier: z.array(Id),
});
export type Story = z.infer<typeof StorySchema>;

export const EventDigestSchema = z.strictObject({
  headline: z.string(),
  summary: z.string(),
  who: z.array(z.string()),
  where: z.string(),
  when: z.string(),
  why_how: z.string(),
  updates: z.array(z.strictObject({ report: z.int().positive(), adds: z.string() })),
  conflicts: z.array(z.strictObject({ reports: z.array(z.int().positive()), point: z.string() })),
  report_story_ids: z.array(Id),
  faithfulness: Ratio.nullable(),
  fallback: z.boolean(),
  reasons: z.array(z.string()),
  /** The model's summary that a check refused, kept so the refusal can be judged. */
  rejected_summary: z.string().nullable(),
});
export type EventDigest = z.infer<typeof EventDigestSchema>;

/** Why and how an event happened, in the model's words; null where its reports give none or no model was asked. */
export const EventExplanationSchema = z.strictObject({
  why: z.string().min(1).max(1000).nullable(),
  how: z.string().min(1).max(1000).nullable(),
  /** The reports read, so the words are kept while they still describe the event. */
  report_story_ids: z.array(Id),
  reasons: z.array(z.string()),
});
export type EventExplanation = z.infer<typeof EventExplanationSchema>;

const KeywordSchema = z.strictObject({ term: z.string(), score: z.number().finite() });

/** The first sentence of one of a topic's most representative stories. */
const TopicSentenceSchema = z.strictObject({ story_id: Id, sentence: z.string().min(1) });
export type TopicSentence = z.infer<typeof TopicSentenceSchema>;

/** Why a name is not the model's: not yet asked, an unusable reply, or the check that refused it. */
export const LabelReasonSchema = z.enum([
  "not_labelled", "unusable_reply", "refused_title", "unsupported_word", "duplicate_name",
]);
export type LabelReason = z.infer<typeof LabelReasonSchema>;

/** Whether the stored name passed the name checks, or why not; a reader-facing surface shows only a passed name. */
export const NameCheckSchema = z.enum([
  "passed", "not_checked", "keywords_only", "refused_title", "unsupported_word", "duplicate_name",
]);
export type NameCheck = z.infer<typeof NameCheckSchema>;

export const TopicSchema = z.strictObject({
  topic_id: Count,
  /** Made from story ids when the topic first appears; a later fit that keeps its stories keeps the key. */
  topic_key: Id,
  /** The last day of the window that first found this topic. */
  first_seen: Day,
  label: z.string().min(1),
  summary: z.string().nullable(),
  /** Why the name is not the model's, or null for a model name. */
  label_reason: LabelReasonSchema.nullable(),
  /** Set by the describe step from the current members and every other name. */
  label_check: NameCheckSchema.default("not_checked"),
  /** Cosine of the name and summary to the topic's centre; null until scored or without a model name. */
  label_faithfulness: z.number().min(-1).max(1).nullable(),
  keywords: z.array(KeywordSchema),
  topic_sentences: z.array(TopicSentenceSchema),
  story_count: Count,
  source_count: Count,
  central_story_ids: z.array(Id),
  centroid: Vector,
  assign_threshold: z.number().min(-1).max(1),
});
export type Topic = z.infer<typeof TopicSchema>;

export const StoryGroupSchema = z.strictObject({
  group_id: Id,
  story_ids: z.array(Id).min(1),
  central_story_id: Id,
  topic_id: z.int().min(-1),
  probability: Ratio,
});
export type StoryGroup = z.infer<typeof StoryGroupSchema>;

export const StoryEventSchema = z.strictObject({
  event_id: Id,
  topic_id: z.int().min(-1),
  group_ids: z.array(Id).min(1),
  central_group_id: Id,
  story_ids: z.array(Id).min(1),
  source_count: Count,
  first_published_at: Instant.nullable(),
  last_published_at: Instant.nullable(),
  digest: EventDigestSchema.nullable(),
  explanation: EventExplanationSchema.nullable().default(null),
});
export type StoryEvent = z.infer<typeof StoryEventSchema>;

export const SweepRowSchema = z.strictObject({
  min_cluster_size: z.int().positive(),
  min_samples: z.int().positive(),
  topics: Count,
  outlier_share: Ratio,
  largest_share: Ratio,
  relative_validity: z.number().finite().nullable(),
});
export type SweepRow = z.infer<typeof SweepRowSchema>;

export const TopicMetricsSchema = z.strictObject({
  stories: Count,
  story_groups: Count,
  topics: Count,
  events: Count,
  multi_report_events: Count,
  outlier_share: Ratio,
  largest_topic_share: Ratio,
  keyword_diversity: Ratio,
  silhouette: z.number().min(-1).max(1).nullable(),
  dbcv: z.number().min(-1).max(1).nullable(),
  coherence_cv: z.number().finite().nullable(),
  near_copy_pairs: Count,
  related_pairs: Count,
  skipped_stories: Count,
  /** Story groups the saved map had not seen. */
  new_story_groups: Count,
  /** The share of new story groups that fit no saved topic; null when the run refitted. */
  new_unassigned_share: Ratio.nullable(),
});
export type TopicMetrics = z.infer<typeof TopicMetricsSchema>;

export const MeasureIdSchema = z.enum([
  "outlier_share", "silhouette", "dbcv", "coherence_cv", "keyword_diversity", "largest_topic_share",
  "label_faithfulness", "label_parse_rate", "digest_pass_rate", "new_unassigned_share",
]);
export type MeasureId = z.infer<typeof MeasureIdSchema>;

export const QualityMeasureSchema = z.strictObject({
  id: MeasureIdSchema,
  value: z.number().finite().nullable(),
  at_least: z.number().finite().nullable(),
  at_most: z.number().finite().nullable(),
  status: z.enum(["good", "watch", "unmeasured"]),
});
export type QualityMeasure = z.infer<typeof QualityMeasureSchema>;

export const RecipeSchema = z.strictObject({
  encoder_model: z.string(),
  encoder_revision: z.string(),
  preset_sha256: z.string(),
  topic_prefix: z.string(),
  event_prefix: z.string(),
  settings_version: z.string(),
});
export type Recipe = z.infer<typeof RecipeSchema>;

/** Which model and prompts wrote the names and digests. */
export const GenerationRecipeSchema = z.strictObject({
  model_id: z.string().min(1),
  preset_sha256: z.string(),
  files_sha256: z.string(),
  label_prompt_sha256: z.string(),
  digest_prompt_sha256: z.string(),
  /** Empty in a map saved before events were explained. */
  explain_prompt_sha256: z.string().default(""),
});
export type GenerationRecipe = z.infer<typeof GenerationRecipeSchema>;

export { FitReasonSchema, type FitReason };

export const StageTimeSchema = z.strictObject({
  stage: z.string().min(1).max(32),
  duration_ms: z.number().nonnegative(),
  items: Count,
});
export type StageTime = z.infer<typeof StageTimeSchema>;

export const BriefingSchema = z.strictObject({
  /** Null when the model's reply was refused; the reasons say why. */
  text: z.string().nullable(),
  faithfulness: Ratio.nullable(),
  reasons: z.array(z.string()),
});
export type Briefing = z.infer<typeof BriefingSchema>;

export const TopicMapSchema = z.strictObject({
  version,
  window: z.strictObject({ from: Day, to: Day }),
  generated_at: Instant,
  recipe: RecipeSchema,
  generation: GenerationRecipeSchema.nullable(),
  /** Why this run fitted the topics again, or null when it kept the saved ones. */
  fit_reason: FitReasonSchema.nullable(),
  /** The last day of the window the topics were last fitted on. */
  fitted_on: Day,
  /** New stories stopped fitting the saved topics, so the next run fits again. */
  refit_due: z.boolean(),
  briefing: BriefingSchema.nullable(),
  topics: z.array(TopicSchema),
  story_groups: z.array(StoryGroupSchema),
  events: z.array(StoryEventSchema),
  stories: z.array(StorySchema),
  metrics: TopicMetricsSchema,
  quality: z.array(QualityMeasureSchema),
  sweep: z.array(SweepRowSchema),
  stages: z.array(StageTimeSchema),
}).meta(meta);
export type TopicMap = z.infer<typeof TopicMapSchema>;

/** What a run reads from the map the run before it saved; 2026-12-25 kept the same fields. */
export const PreviousTopicMapSchema = TopicMapSchema.pick({
  version: true, recipe: true, generation: true, fitted_on: true, refit_due: true, topics: true,
  story_groups: true, events: true, metrics: true, sweep: true,
}).extend({ version: z.enum(["2026-12-25", TRACK_TOPICS_VERSION]) }).meta(meta);
export type PreviousTopicMap = z.infer<typeof PreviousTopicMapSchema>;

export const BuildTopicMapRequestSchema = z.strictObject({
  version,
  window: z.strictObject({ from: Day, to: Day }),
  stories: z.array(StorySchema).min(1),
  /** "auto" refits when the saved map is missing, stale or drifting; "update" keeps it when it can. */
  mode: z.enum(["auto", "fit", "update"]),
  previous: PreviousTopicMapSchema.nullable(),
  /** The snapshot the run loaded, part of every ID it mints; null for an empty start. */
  base_snapshot_id: z.string().max(200).nullable(),
  /** The link stage embedded the tree with a new recipe, so saved topic centres mean nothing now. */
  recipe_changed: z.boolean(),
}).meta(meta);
export type BuildTopicMapRequest = z.infer<typeof BuildTopicMapRequestSchema>;

export const ScoreTopicMapRequestSchema = z.strictObject({ version, map: TopicMapSchema }).meta(meta);
export type ScoreTopicMapRequest = z.infer<typeof ScoreTopicMapRequestSchema>;

/** A story of one of a topic's story clusters, as its name is made and checked from it. */
const NamingStorySchema = StorySchema.pick({ title: true, summary: true, source_name: true });
const NeighbourSchema = z.strictObject({
  /** The nearby topic's name, when it holds one. */
  name: z.string().max(500).nullable(),
  headlines: z.array(z.strictObject({ key: Id, title: z.string().max(500), source_name: z.string() })),
});

export const SuggestTopicNamesRequestSchema = z.strictObject({
  version,
  keywords: z.array(z.string().max(200)).max(20),
  /** The topic's topic sentences, each with the story cluster it comes from. */
  sentences: z.array(z.strictObject({ key: Id, sentence: z.string().max(1000) })).max(5),
  /** Every story cluster of the topic, the most central first; the key decides whether the namer may read it. */
  clusters: z.array(z.strictObject({ key: Id, stories: z.array(NamingStorySchema).min(1) })).min(1),
  /** The nearest topics, as contrast. */
  neighbours: z.array(NeighbourSchema).max(10),
  /** The names other topics hold. */
  taken: z.array(z.string().max(500)),
}).meta(meta);
export type SuggestTopicNamesRequest = z.infer<typeof SuggestTopicNamesRequestSchema>;

export const SuggestTopicNamesResponseSchema = z.strictObject({
  version,
  title: z.string().min(1),
  summary: z.string().nullable(),
  reason: LabelReasonSchema.nullable(),
  check: NameCheckSchema,
}).meta(meta);
export type SuggestTopicNamesResponse = z.infer<typeof SuggestTopicNamesResponseSchema>;

export const EventReportSchema = z.strictObject({
  story_id: Id,
  date: Day,
  source_name: z.string().min(1),
  title: z.string().min(1).max(500),
  summary: z.string().min(1).max(20_000),
});
export type EventReport = z.infer<typeof EventReportSchema>;

export const DigestEventRequestSchema = z.strictObject({
  version,
  reports: z.array(EventReportSchema).min(2).max(10),
}).meta(meta);
export type DigestEventRequest = z.infer<typeof DigestEventRequestSchema>;

export const DigestEventResponseSchema = z.strictObject({ version, digest: EventDigestSchema }).meta(meta);
export type DigestEventResponse = z.infer<typeof DigestEventResponseSchema>;

export const ExplainEventRequestSchema = z.strictObject({
  version,
  /** Fewer than two differing reports are answered without a model. */
  reports: z.array(EventReportSchema).min(1).max(10),
}).meta(meta);
export type ExplainEventRequest = z.infer<typeof ExplainEventRequestSchema>;

export const ExplainEventResponseSchema = z.strictObject({ version, explanation: EventExplanationSchema }).meta(meta);
export type ExplainEventResponse = z.infer<typeof ExplainEventResponseSchema>;

export const WriteBriefingRequestSchema = z.strictObject({
  version,
  window: z.strictObject({ from: Day, to: Day }),
  events: z.array(z.strictObject({ headline: z.string().max(500), summary: z.string().max(20_000) })).min(1).max(12),
}).meta(meta);
export type WriteBriefingRequest = z.infer<typeof WriteBriefingRequestSchema>;

export const WriteBriefingResponseSchema = z.strictObject({ version, briefing: BriefingSchema }).meta(meta);
export type WriteBriefingResponse = z.infer<typeof WriteBriefingResponseSchema>;

/** Story sets replayed through the event linker, and story pairs whose topic-stage similarity is wanted. */
export const LinkStorySetsRequestSchema = z.strictObject({
  version,
  sets: z.array(z.array(StorySchema).min(1)).min(1),
  compare: z.array(z.tuple([Id, Id])),
}).meta(meta);
export type LinkStorySetsRequest = z.infer<typeof LinkStorySetsRequestSchema>;

export const LinkStorySetsResponseSchema = z.strictObject({
  version,
  /** The story ids of each event; a set is linked on its own, so no event crosses sets. */
  events: z.array(z.array(Id).min(1)),
  similarity: z.array(z.number().min(-1).max(1)),
}).meta(meta);
export type LinkStorySetsResponse = z.infer<typeof LinkStorySetsResponseSchema>;

export const TrackTopicsHealthSchema = z.strictObject({
  version,
  status: z.literal("ok"),
  capabilities: z.strictObject({ embedding: z.boolean(), generation: z.boolean(), faithfulness: z.boolean() }),
  generation: GenerationRecipeSchema.nullable(),
}).meta(meta);
export type TrackTopicsHealth = z.infer<typeof TrackTopicsHealthSchema>;

export const TrackTopicsRefusalSchema = z.strictObject({
  version,
  code: z.enum(["INVALID_REQUEST", "BODY_TOO_LARGE", "CAPABILITY_UNAVAILABLE", "OPERATION_FAILED"]),
}).meta(meta);
export type TrackTopicsRefusal = z.infer<typeof TrackTopicsRefusalSchema>;

const route = `/api/${TRACK_TOPICS_VERSION}`;
export const HEALTH_PATH = `${route}/get-track-topics-health` as const;
export const SCHEMA_PATH = `${route}/get-track-topics-schema` as const;
export const BUILD_TOPIC_MAP_PATH = `${route}/build-topic-map` as const;
export const SUGGEST_TOPIC_NAMES_PATH = `${route}/suggest-topic-names` as const;
export const DIGEST_EVENT_PATH = `${route}/digest-event` as const;
export const EXPLAIN_EVENT_PATH = `${route}/explain-event` as const;
export const SCORE_TOPIC_MAP_PATH = `${route}/score-topic-map` as const;
export const WRITE_BRIEFING_PATH = `${route}/write-briefing` as const;
export const LINK_STORY_SETS_PATH = `${route}/link-story-sets` as const;

const ref = (name: string) => ({ "application/json": { schema: { $ref: `#/components/schemas/${name}` } } });
export const describePostRoute = (request: string, response: string) => ({ post: {
  requestBody: { required: true, content: ref(request) },
  responses: {
    200: { description: "Result", content: ref(response) },
    400: { description: "Invalid request", content: ref("Refusal") },
    503: { description: "A model this method needs was not provided at startup", content: ref("Refusal") },
  },
} });
export const describeSchema = (schema: z.ZodType) => z.toJSONSchema(schema, { unrepresentable: "any" });

export function describeTrackTopicsRoutes() {
  const post = describePostRoute;
  const json = describeSchema;
  return {
    openapi: "3.1.0",
    info: { title: "Track topics", version: TRACK_TOPICS_VERSION },
    paths: {
      [HEALTH_PATH]: { get: { responses: { 200: { description: "Health", content: ref("Health") } } } },
      [BUILD_TOPIC_MAP_PATH]: post("BuildTopicMapRequest", "TopicMap"),
      [SUGGEST_TOPIC_NAMES_PATH]: post("SuggestTopicNamesRequest", "SuggestTopicNamesResponse"),
      [DIGEST_EVENT_PATH]: post("DigestEventRequest", "DigestEventResponse"),
      [EXPLAIN_EVENT_PATH]: post("ExplainEventRequest", "ExplainEventResponse"),
      [SCORE_TOPIC_MAP_PATH]: post("ScoreTopicMapRequest", "TopicMap"),
      [WRITE_BRIEFING_PATH]: post("WriteBriefingRequest", "WriteBriefingResponse"),
      [LINK_STORY_SETS_PATH]: post("LinkStorySetsRequest", "LinkStorySetsResponse"),
    },
    components: { schemas: {
      Health: json(TrackTopicsHealthSchema), Refusal: json(TrackTopicsRefusalSchema),
      BuildTopicMapRequest: json(BuildTopicMapRequestSchema), TopicMap: json(TopicMapSchema),
      SuggestTopicNamesRequest: json(SuggestTopicNamesRequestSchema),
      SuggestTopicNamesResponse: json(SuggestTopicNamesResponseSchema),
      DigestEventRequest: json(DigestEventRequestSchema), DigestEventResponse: json(DigestEventResponseSchema),
      ExplainEventRequest: json(ExplainEventRequestSchema), ExplainEventResponse: json(ExplainEventResponseSchema),
      ScoreTopicMapRequest: json(ScoreTopicMapRequestSchema),
      WriteBriefingRequest: json(WriteBriefingRequestSchema), WriteBriefingResponse: json(WriteBriefingResponseSchema),
      LinkStorySetsRequest: json(LinkStorySetsRequestSchema), LinkStorySetsResponse: json(LinkStorySetsResponseSchema),
    } },
  };
}
