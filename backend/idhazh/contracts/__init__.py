"""Every Python-owned persisted shape, as a Pydantic model.

This package is the bottom of the dependency graph and MUST NOT import any other
subpackage of `idhazh` (CLAUDE.md section 4). A contract that imports a stage is
a contract that cannot be loaded by a test of that stage.

`CONTRACTS` registers version-bearing documents. The TypeScript planner owns its
request, stage, row and file contracts.
"""

from typing import Final

from idhazh.contracts.app_config import AppConfig
from idhazh.contracts.appearance_config import AppearanceConfig
from idhazh.contracts.article import Article, ArticleStatus
from idhazh.contracts.article_corpus import (
    ArticleCorpusRow,
    ArticleCorpusSeal,
    ArticleCorpusSnapshot,
    CorpusObservation,
)
from idhazh.contracts.base import (
    ChangelogEntry,
    Contract,
    Model,
    StalePayloadError,
    canonical_json,
    derive_output_digest,
    derive_url_key,
)
from idhazh.contracts.collection_prune import CollectionPruneRow
from idhazh.contracts.console_band import ConsoleBand
from idhazh.contracts.content_similarity_judge_evaluation import (
    EvaluationLabels,
    EvaluationReport,
    EvaluationRun,
    EvaluationSet,
)
from idhazh.contracts.corpus_handoff import CorpusHandoff
from idhazh.contracts.corpus_squash_checkpoint import CorpusSquashCheckpoint
from idhazh.contracts.council_invocation import PreparationReceipt, Selection, ShardFiles
from idhazh.contracts.council_run_record import CouncilRunRecord
from idhazh.contracts.counterfactual_score import CounterfactualScoreRow
from idhazh.contracts.day_metrics import DayMetrics
from idhazh.contracts.digest_day import (
    DigestDay,
    DigestItem,
    DigestRunRef,
    DigestVerticalRef,
    DigestVisual,
)
from idhazh.contracts.digest_run_fragment import DigestRunFragment
from idhazh.contracts.digest_view import (
    DigestCoverage,
    DigestView,
    DigestViewItem,
    DigestViewVisual,
)
from idhazh.contracts.element import ElementTable
from idhazh.contracts.eval_row import ConfidenceBand, EvalRow
from idhazh.contracts.evidence import EvidenceItem
from idhazh.contracts.feed_health import FeedHealthRow
from idhazh.contracts.feed_retirement import FeedRetirementRow
from idhazh.contracts.file_envelope import FileEnvelope
from idhazh.contracts.fingerprint import PipelineInputs
from idhazh.contracts.harvest_corpus_run import HarvestCorpusRun
from idhazh.contracts.host_fingerprint import HostFingerprintRow
from idhazh.contracts.icon_manifest import IconManifest
from idhazh.contracts.item_health import ItemHealthRow
from idhazh.contracts.item_health_summary import ItemHealthSummaryRow
from idhazh.contracts.label_row import LabelRow
from idhazh.contracts.ledger_index import CompactEntry, CompactIndex, RawDayIndex
from idhazh.contracts.ledger_name import LedgerName
from idhazh.contracts.live_index import LiveDayEntry, LiveIndex, LiveLedgerRecord
from idhazh.contracts.live_telemetry_run import (
    LiveTelemetryRunRow,
    LiveTelemetryRunStatus,
    LiveTelemetryTrigger,
)
from idhazh.contracts.machine_panels import MachinePanels
from idhazh.contracts.model_guardrails_canary_run import CanaryRunRow
from idhazh.contracts.model_guardrails_canary_verdict import CanaryVerdictRow
from idhazh.contracts.pages_publication import (
    PagesDecisionReason,
    PagesJobConclusion,
    PagesOutcome,
    PagesPublicationRow,
    PagesTrigger,
)
from idhazh.contracts.pipeline_tests import PipelineTestsConfig
from idhazh.contracts.publication_inventory import PublicationInventory
from idhazh.contracts.publication_receipt import PublicationReceipt
from idhazh.contracts.reference_dataset import (
    ReferenceCollectionMetadata,
    ReferenceDatasetLocalConfig,
    ReferenceDatasetRow,
    ReferenceExtractionRow,
    ReferenceManifestRow,
    ReferenceSelectionRow,
)
from idhazh.contracts.review_queue import ReviewQueue
from idhazh.contracts.run_manifest import (
    ConfigDigest,
    ModelRole,
    ModelUse,
    RunManifest,
    RunRecord,
    RunStatus,
    VerticalCount,
)
from idhazh.contracts.run_plan import PlannedItem, RunPlan
from idhazh.contracts.run_shards import RunShards
from idhazh.contracts.search_index import SearchIndex
from idhazh.contracts.seen import PublishedRow, SeenRow
from idhazh.contracts.selected_top_story_row import SelectedTopStoryRow, TopStoryReasonKind
from idhazh.contracts.selection_run_row import SelectionRunRow, TopStoriesSelectionMode
from idhazh.contracts.similarity_holdout_pair import SimilarityHoldoutPair
from idhazh.contracts.source_form import SourceForm
from idhazh.contracts.source_health_view import SourceHealthView
from idhazh.contracts.sources import FeedDef, SalienceFeedDef, Sources
from idhazh.contracts.story_clusters_row import StoryClustersRow
from idhazh.contracts.story_encoder_candidate import (
    CandidateVectorState,
    CandidateVectorUnit,
    PinnedEncoderCandidate,
)
from idhazh.contracts.story_grouping_row import StoryGroupingRow
from idhazh.contracts.story_similarity_draw_sampling import ContentSimilarityDrawSampling
from idhazh.contracts.story_similarity_judge_feedback import JudgeFeedback
from idhazh.contracts.story_similarity_pair_verdict import StorySimilarityPairVerdict
from idhazh.contracts.story_similarity_runner_report import StorySimilarityRunnerReport
from idhazh.contracts.story_similarity_score_pool import ContentSimilarityScorePool
from idhazh.contracts.story_similarity_threshold_history_row import (
    StorySimilarityThresholdHistoryRow,
)
from idhazh.contracts.summary import Summary, SummaryStatus
from idhazh.contracts.task_performance import TaskPerformanceRow
from idhazh.contracts.taxonomy import (
    EventDef,
    LensDef,
    Lifecycled,
    LifecycleStatus,
    SourceTier,
    SourceTierDefinition,
    Taxonomy,
    VerticalDef,
)
from idhazh.contracts.vertical_plan import VerticalPlan
from idhazh.contracts.visual import VisualPlan
from idhazh.contracts.visual_data import VisualData
from idhazh.contracts.visual_decision import VisualDecision, VisualKind, VisualState
from idhazh.contracts.visual_label import VisualLabel, VisualLabelDraw, VisualLabelRow
from idhazh.contracts.visual_prune import VisualPruneRow
from idhazh.contracts.visual_telemetry import VisualAggregateRow, VisualAttemptRow
from idhazh.contracts.watchlist import EdgarPolicy, EntityDef, EntityFeed, Watchlist

#: Every top-level persisted document, and the whole of them.
#:
#: **A configuration file this project authors is not on this list.**
#: `ModelsConfig` is the shape of `config/models/<name>.json`, which nothing but
#: this repository writes and nothing but this repository reads, so a registry of
#: persisted documents has nothing to do with it (Guardrail #3, maintainer ruling
#: 2026-09-21).
CONTRACTS: Final[tuple[type[Contract], ...]] = (
    AppConfig,
    AppearanceConfig,
    Article,
    CandidateVectorState,
    CandidateVectorUnit,
    CollectionPruneRow,
    CompactIndex,
    ConsoleBand,
    ContentSimilarityDrawSampling,
    ContentSimilarityScorePool,
    CorpusSquashCheckpoint,
    CorpusHandoff,
    CouncilRunRecord,
    Selection,
    PreparationReceipt,
    ShardFiles,
    CounterfactualScoreRow,
    DayMetrics,
    DigestDay,
    DigestRunFragment,
    DigestView,
    ElementTable,
    EvalRow,
    EvaluationLabels,
    EvaluationReport,
    EvaluationRun,
    EvaluationSet,
    EvidenceItem,
    FeedHealthRow,
    FeedRetirementRow,
    FileEnvelope,
    IconManifest,
    HostFingerprintRow,
    ItemHealthRow,
    ItemHealthSummaryRow,
    JudgeFeedback,
    LabelRow,
    LiveIndex,
    LiveTelemetryRunRow,
    MachinePanels,
    CanaryRunRow,
    CanaryVerdictRow,
    PagesPublicationRow,
    PipelineTestsConfig,
    PinnedEncoderCandidate,
    PublicationInventory,
    PublicationReceipt,
    RawDayIndex,
    ReferenceCollectionMetadata,
    ReferenceDatasetLocalConfig,
    ReferenceDatasetRow,
    ReferenceExtractionRow,
    ReferenceManifestRow,
    ReferenceSelectionRow,
    ReviewQueue,
    VisualDecision,
    RunManifest,
    PublishedRow,
    RunShards,
    SearchIndex,
    SeenRow,
    SelectedTopStoryRow,
    SelectionRunRow,
    SimilarityHoldoutPair,
    SourceHealthView,
    Sources,
    StoryClustersRow,
    StoryGroupingRow,
    StorySimilarityPairVerdict,
    StorySimilarityRunnerReport,
    StorySimilarityThresholdHistoryRow,
    Summary,
    TaskPerformanceRow,
    HarvestCorpusRun,
    Taxonomy,
    VisualAggregateRow,
    VisualAttemptRow,
    VisualData,
    VisualLabelDraw,
    VisualLabelRow,
    VisualPlan,
    VisualPruneRow,
    Watchlist,
)

__all__ = [
    "CONTRACTS",
    "AppConfig",
    "Article",
    "ArticleCorpusRow",
    "ArticleCorpusSeal",
    "ArticleCorpusSnapshot",
    "ArticleStatus",
    "CanaryRunRow",
    "CanaryVerdictRow",
    "ChangelogEntry",
    "CompactEntry",
    "CompactIndex",
    "ConfidenceBand",
    "ConfigDigest",
    "ContentSimilarityScorePool",
    "Contract",
    "CorpusHandoff",
    "CorpusObservation",
    "CorpusSquashCheckpoint",
    "DigestCoverage",
    "DigestDay",
    "DigestItem",
    "DigestRunRef",
    "DigestVerticalRef",
    "DigestView",
    "DigestViewItem",
    "DigestViewVisual",
    "DigestVisual",
    "EdgarPolicy",
    "EntityDef",
    "EntityFeed",
    "EvalRow",
    "EvaluationLabels",
    "EvaluationReport",
    "EvaluationRun",
    "EvaluationSet",
    "EventDef",
    "FeedDef",
    "FileEnvelope",
    "HarvestCorpusRun",
    "LedgerName",
    "LensDef",
    "LifecycleStatus",
    "Lifecycled",
    "LiveDayEntry",
    "LiveIndex",
    "LiveLedgerRecord",
    "LiveTelemetryRunRow",
    "LiveTelemetryRunStatus",
    "LiveTelemetryTrigger",
    "Model",
    "ModelRole",
    "ModelUse",
    "PagesDecisionReason",
    "PagesJobConclusion",
    "PagesOutcome",
    "PagesPublicationRow",
    "PagesTrigger",
    "PipelineInputs",
    "PlannedItem",
    "PublicationInventory",
    "RawDayIndex",
    "RunManifest",
    "RunPlan",
    "RunRecord",
    "RunShards",
    "RunStatus",
    "SalienceFeedDef",
    "SelectedTopStoryRow",
    "SelectionRunRow",
    "SourceForm",
    "SourceTier",
    "SourceTierDefinition",
    "Sources",
    "StalePayloadError",
    "Summary",
    "SummaryStatus",
    "TaskPerformanceRow",
    "Taxonomy",
    "TopStoriesSelectionMode",
    "TopStoryReasonKind",
    "ValidationVerdict",
    "VerticalCount",
    "VerticalDef",
    "VerticalPlan",
    "VisualDecision",
    "VisualKind",
    "VisualLabel",
    "VisualLabelDraw",
    "VisualLabelRow",
    "VisualState",
    "Watchlist",
    "canonical_json",
    "derive_output_digest",
    "derive_url_key",
]
