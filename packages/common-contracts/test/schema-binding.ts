/** Which actual input schemas do contract-binding and planner tests exercise? */
import { z } from "zod";
import { AppConfigJsonSchema } from "../src/schemas/app-config.schema";
import { AppearanceConfigJsonSchema } from "../src/schemas/appearance-config.schema";
import {
  ConsoleBandJsonSchema, DigestDayJsonSchema, DigestViewJsonSchema,
} from "../src/schemas/digest-day.schema";
import { DigestRunManifestJsonSchema } from "../src/schemas/digest-run-manifest.schema";
import { DigestSearchIndexJsonSchema } from "../src/schemas/digest-search-index.schema";
import { ModelGuardrailsCanariesJsonSchema } from "../src/schemas/model-guardrails-canaries.schema";
import { PublicationInventoryJsonSchema } from "../src/schemas/publication-inventory.schema";
import { PublishedLedgerColumns } from "../src/schemas/published-ledger-columns.schema";
import {
  DiscoveredArticleRowSchema,
  ENVELOPE_VERSIONS, FILE_ENVELOPE_VERSION, FileEnvelopeSchema, FOOTER_METADATA_KEYS,
  OPTIONAL_FOOTER_METADATA_KEYS, PLANNER_FOOTER_METADATA_KEYS,
  PLANNER_OPTIONAL_FOOTER_METADATA_KEYS, FeedHealthRowSchema, FeedHealthStateRowSchema,
  FeedHealthReliabilitySchema, FeedHealthRejectionCountSchema, FeedIngestCandidateSchema,
  FetchedDocumentSchema, SourceArticleOutcomeSchema, RejectedArticleRowSchema, ExtractionQualitySchema,
  ParsedFeedBatchSchema, SelectedFeedBatchSchema, PartitionedFeedBatchSchema,
  PlannerStageContextSchema, PlannerStageRequestSchema, PlannerArticleEvidenceSchema,
  PlannerHarvestObservationSchema, PlannerDiscoveredEvidenceSchema, PlannerDiscoveredRowSchema,
  PlannerDiscoveredAvailableSchema, PlannerDiscoveredUnavailableSchema, PreflightFreshnessSchema,
  StageReferenceRequestSchema, PartitionArticlesRequestSchema,
  PlannerRejectionCountSchema, PlannerHealthDaySchema, PlannerRequestReportSchema,
  PlannerFeedEntrySchema, PlannerFeedOfferSchema,
  SelectedArticleContentSchema, PlanRunRowSchema, PlanApiTimingSchema, SelectionMetricsSchema,
  PlannerFileEnvelopeSchema, RecordedIdentitySchema,
  RowIdentitySchema,
  ROW_IDENTITY_COLUMN_VERSIONS, SourceSnapshotSchema, WriterIdentitySchema,
  SelectedArticleRowSchema, SelectedArticleRatingsSchema, SelectedArticleAdjustmentSchema,
  SelectedArticleMetadataSchema, SelectedArtifactArticleSchema, SelectedArticlesArtifactSchema,
  DigestSelectedArticlesArtifactSchema,
  PublicationEntryInputSchema, PublicationInventoryInputSchema, PUBLICATION_INVENTORY_VERSION,
  RawArticleFreshnessSchema, AdmittedArticleFreshnessSchema, ScreenedCandidateSchema,
  NumericalSelectionInputSchema, NumericalSelectionOutputSchema,
  FeedOutcomePayloadSchema, ReadTaskPerformanceRowSchema, TaskPerformanceRowSchema, CanaryRunRowSchema, CanaryVerdictRowSchema,
  AcceptedActiveSliceSchema, LifecycleChangeSchema, StoryClustersRowSchema, StoryGroupingRowSchema,
  WorkerSummaryReadSchema, WorkerHealthReadSchema, WORKER_SUMMARY_SUFFIX, WORKER_HEALTH_SUFFIX,
  CouncilRunRecordSchema,
} from "../src/index";

export const runtimeSchemas = {
  CouncilRunRecord: CouncilRunRecordSchema,
  RawArticleFreshness: RawArticleFreshnessSchema, AdmittedArticleFreshness: AdmittedArticleFreshnessSchema,
  ScreenedCandidate: ScreenedCandidateSchema, NumericalSelectionInput: NumericalSelectionInputSchema,
  NumericalSelectionOutput: NumericalSelectionOutputSchema,
  SourceSnapshot: SourceSnapshotSchema, FeedIngestCandidate: FeedIngestCandidateSchema,
  FeedOutcomePayload: FeedOutcomePayloadSchema,
  WriterIdentity: WriterIdentitySchema, RowIdentity: RowIdentitySchema, FileEnvelope: FileEnvelopeSchema,
  PlannerFileEnvelope: PlannerFileEnvelopeSchema, FeedHealthRow: FeedHealthRowSchema,
  TaskPerformanceRow: TaskPerformanceRowSchema, CanaryRunRow: CanaryRunRowSchema,
  CanaryVerdictRow: CanaryVerdictRowSchema,
  AcceptedActiveSlice: AcceptedActiveSliceSchema,
  LifecycleChange: LifecycleChangeSchema,
  StoryClustersRow: StoryClustersRowSchema,
  StoryGroupingRow: StoryGroupingRowSchema,
  FetchedDocument: FetchedDocumentSchema,
  SourceArticleOutcome: SourceArticleOutcomeSchema, RejectedArticleRow: RejectedArticleRowSchema,
  ExtractionQuality: ExtractionQualitySchema, PlannerStageContext: PlannerStageContextSchema,
  PlannerStageRequest: PlannerStageRequestSchema, PlannerArticleEvidence: PlannerArticleEvidenceSchema,
  RecordedIdentity: RecordedIdentitySchema,
  PlannerHarvestObservation: PlannerHarvestObservationSchema,
  PlannerDiscoveredRow: PlannerDiscoveredRowSchema, PlannerDiscoveredAvailable: PlannerDiscoveredAvailableSchema,
  PlannerDiscoveredUnavailable: PlannerDiscoveredUnavailableSchema, PreflightFreshness: PreflightFreshnessSchema,
  ParsedFeedBatch: ParsedFeedBatchSchema, SelectedFeedBatch: SelectedFeedBatchSchema,
  PartitionedFeedBatch: PartitionedFeedBatchSchema, StageReferenceRequest: StageReferenceRequestSchema,
  PartitionArticlesRequest: PartitionArticlesRequestSchema,
  PlannerRejectionCount: PlannerRejectionCountSchema, PlannerHealthDay: PlannerHealthDaySchema,
  PlannerFeedEntry: PlannerFeedEntrySchema, PlannerFeedOffer: PlannerFeedOfferSchema,
  PlannerRequestReport: PlannerRequestReportSchema, SelectedArticleContent: SelectedArticleContentSchema,
  DiscoveredArticleRow: DiscoveredArticleRowSchema, SelectedArticleRow: SelectedArticleRowSchema,
  SelectedArticleRatings: SelectedArticleRatingsSchema,
  SelectedArticleAdjustment: SelectedArticleAdjustmentSchema,
  SelectedArticleMetadata: SelectedArticleMetadataSchema, SelectedArtifactArticle: SelectedArtifactArticleSchema,
  SelectedArticlesArtifact: SelectedArticlesArtifactSchema,
  DigestSelectedArticlesArtifact: DigestSelectedArticlesArtifactSchema,
  FeedHealthStateRow: FeedHealthStateRowSchema, FeedHealthReliability: FeedHealthReliabilitySchema,
  FeedHealthRejectionCount: FeedHealthRejectionCountSchema, PlanRunRow: PlanRunRowSchema,
  PlanApiTiming: PlanApiTimingSchema,
  SelectionMetrics: SelectionMetricsSchema,
} satisfies Record<string, z.ZodType>;

export const schemas = Object.fromEntries(
  Object.entries(runtimeSchemas).map(([name, schema]) => [name, z.toJSONSchema(schema, { io: "input" })]),
);
export default schemas;
export const plannerStageSchemas = {
  PlannerDiscoveredEvidence: z.toJSONSchema(PlannerDiscoveredEvidenceSchema, { io: "input" }),
};
export const footerKeys = FOOTER_METADATA_KEYS;
export const optionalFooterKeys = OPTIONAL_FOOTER_METADATA_KEYS;
export const publicationInputSchemas = {
  PublicationEntry: z.toJSONSchema(PublicationEntryInputSchema, { io: "input" }),
  PublicationInventory: z.toJSONSchema(PublicationInventoryInputSchema, { io: "input" }),
};
export const workerOutputInputSchemas = {
  WorkerSummary: z.toJSONSchema(WorkerSummaryReadSchema, { io: "input" }),
  WorkerHealth: z.toJSONSchema(WorkerHealthReadSchema, { io: "input" }),
};
export const publicationContractSchemas = {
  AppConfig: AppConfigJsonSchema,
  AppearanceConfig: AppearanceConfigJsonSchema,
  ConsoleBand: ConsoleBandJsonSchema,
  DigestDay: DigestDayJsonSchema,
  DigestView: DigestViewJsonSchema,
  RunManifest: DigestRunManifestJsonSchema,
  SearchIndex: DigestSearchIndexJsonSchema,
  ModelGuardrailsCanaries: ModelGuardrailsCanariesJsonSchema,
  PublicationInventory: PublicationInventoryJsonSchema,
};
const taskPerformanceCases = import.meta.main && process.argv.includes("--task-performance-cases")
  ? z.array(z.unknown()).parse(await Bun.stdin.json()).map((value) => ReadTaskPerformanceRowSchema.safeParse(value).success)
  : [];
if (import.meta.main) process.stdout.write(`${JSON.stringify({
  ...schemas, __footer_keys: footerKeys, __optional_footer_keys: optionalFooterKeys,
  __planner_footer_keys: PLANNER_FOOTER_METADATA_KEYS,
  __planner_optional_footer_keys: PLANNER_OPTIONAL_FOOTER_METADATA_KEYS,
  __envelope_versions: ENVELOPE_VERSIONS, __file_envelope_version: FILE_ENVELOPE_VERSION,
  __planner_stage_schemas: plannerStageSchemas,
  __row_identity_column_versions: ROW_IDENTITY_COLUMN_VERSIONS,
  __publication_inputs: publicationInputSchemas,
  __publication_input_versions: { PublicationInventory: PUBLICATION_INVENTORY_VERSION },
  __worker_output_inputs: workerOutputInputSchemas,
  __publication_contract_schemas: publicationContractSchemas,
  __published_ledger_columns: PublishedLedgerColumns,
  __worker_output_suffixes: { summary: WORKER_SUMMARY_SUFFIX, health: WORKER_HEALTH_SUFFIX },
  __task_performance_cases: taskPerformanceCases,
})}\n`);
