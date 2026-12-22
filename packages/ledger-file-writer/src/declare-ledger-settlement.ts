/** Which key, settlement, year layout and contracts does each raw-and-compact ledger declare? */
import {
  CanaryRunRowContract, CanaryRunRowReadContracts, CanaryVerdictRowContract, CanaryVerdictRowReadContracts,
  CollectionPruneRowContract, corpusReceiptContract, CounterfactualScoreRowContract, FeedHealthRowContract,
  FeedRetirementRowContract, ItemHealthSummaryRowContract, LiveTelemetryRunRowContract, PagesPublicationRowContract,
  runShardsContract, SeenRowContract, SelectedTopStoryRowContract, SelectionRunRowContract,
  SimilarityHoldoutPairContract, StoryGroupingRowContract, StrictPublishedRowContract, VisualPruneRowContract,
} from "@idhazh/common-contracts";
import { SimilarityPairRowContract } from "@idhazh/common-contracts/similarity-judge/pair-row";
import {
  RETIRED_THRESHOLD_COLUMNS, SimilarityThresholdRowContract,
} from "@idhazh/common-contracts/similarity-judge/threshold-row";
import { admitCurrentContract } from "./admit-current-contract";
import { councilRunRecordsAdmission } from "./admission/council-run-records";
import { hostFingerprintAdmission } from "./admission/host-fingerprint";
import { itemHealthAdmission } from "./admission/item-health";
import { storyClustersAdmission } from "./admission/story-clusters";
import { summaryQualityEvalsAdmission } from "./admission/summary-quality-evals";
import { taskPerformanceAdmission } from "./admission/task-performance";
import { visualDesignAttemptsAdmission } from "./admission/visual-design-attempts";
import { declareDoorLedger } from "./declare-door-ledger";
import { declarePlannerLedger } from "./declare-planner-ledger";
import { similarityJudgeLedgerContract } from "./judge-ledger-contract";
import type { LedgerDeclarations } from "./ledger-declaration";
import { PLANNER_CONTRACTS } from "./registration";
import { preferAnsweredFeedHealth } from "./settle/prefer-answered-feed-health";
import { preferLatestHoldoutMark } from "./settle/prefer-latest-holdout-mark";
import { preferMachineItemHealth } from "./settle/prefer-machine-item-health";
import { preferNewestStoryGrouping } from "./settle/prefer-newest-story-grouping";
import { harvestAttempts } from "./settle/settle-harvest-attempts";
import { hostRows } from "./settle/settle-host-rows";
import { runShards } from "./settle/settle-run-shards";
import { storyClusterObservations } from "./settle/settle-story-cluster-observations";
import { firstWins, preferring } from "./settle/settle-units-then-key";

export type { LedgerDeclaration, RawAndCompactLedgerName } from "./ledger-declaration";

/** The native judge ledgers take their settle key from the bridge Python reads, so the two cannot disagree. */
const pair = similarityJudgeLedgerContract("pair-verdicts");
const threshold = similarityJudgeLedgerContract("threshold-history");
if (pair?.ledger !== "pair-verdicts" || threshold?.ledger !== "threshold-history") {
  throw new Error("the judge bridge no longer declares both native judge ledgers");
}

/**
 * Keys are the door table in `backend/idhazh/ledger/keys.py`, copied as declared data. The host key is the one the
 * table states for job-only readers; its rule settles by `host_record_key` instead.
 */
export const LEDGER_DECLARATIONS = {
  // The planner family settles by its own rule and lays a year out as one row group, so its bytes do not change.
  "discovered-articles": declarePlannerLedger("discovered-articles", { contract: PLANNER_CONTRACTS["discovered-articles"] }),
  "selected-articles": declarePlannerLedger("selected-articles", { contract: PLANNER_CONTRACTS["selected-articles"] }),
  "rejected-articles": declarePlannerLedger("rejected-articles", { contract: PLANNER_CONTRACTS["rejected-articles"] }),
  "feed-health-state": declarePlannerLedger("feed-health-state", { contract: PLANNER_CONTRACTS["feed-health-state"] }),
  "plan-runs": declarePlannerLedger("plan-runs", { contract: PLANNER_CONTRACTS["plan-runs"] }),

  "visual-design-attempts": declareDoorLedger("visual-design-attempts", {
    key: ["date", "run_id", "item_id", "visual_id"], rule: firstWins, admission: visualDesignAttemptsAdmission,
  }),
  "gardener": declareDoorLedger("gardener", {
    key: ["date", "run_id", "task"], rule: firstWins, admission: admitCurrentContract(CollectionPruneRowContract),
  }),
  "visual-prunes": declareDoorLedger("visual-prunes", {
    key: ["date", "run_id"], rule: firstWins, admission: admitCurrentContract(VisualPruneRowContract),
  }),
  "feed-retirements": declareDoorLedger("feed-retirements", {
    key: ["endpoint_key"], rule: firstWins, admission: admitCurrentContract(FeedRetirementRowContract), dateless: true,
  }),
  "item-health": declareDoorLedger("item-health", {
    key: ["date", "run_id", "item_id"], rule: preferring(preferMachineItemHealth), admission: itemHealthAdmission,
  }),
  "item-health-summary": declareDoorLedger("item-health-summary", {
    key: ["date", "stage"], rule: firstWins, admission: admitCurrentContract(ItemHealthSummaryRowContract),
  }),
  "summary-quality-evals": declareDoorLedger("summary-quality-evals", {
    key: ["url_key", "output_digest", "scorer_version"], rule: firstWins, admission: summaryQualityEvalsAdmission,
  }),
  "host-fingerprint": declareDoorLedger("host-fingerprint", {
    key: ["date", "run_id", "job", "shard"], rule: hostRows, admission: hostFingerprintAdmission,
  }),
  "task-performance": declareDoorLedger("task-performance", {
    key: ["date", "run_id", "pipeline_name", "task_name", "shard"], rule: firstWins, admission: taskPerformanceAdmission,
  }),
  "harvest-corpus-runs": declareDoorLedger("harvest-corpus-runs", {
    key: ["date", "run_id", "attempt"], rule: harvestAttempts, admission: admitCurrentContract(corpusReceiptContract),
  }),
  "counterfactual-scores": declareDoorLedger("counterfactual-scores", {
    key: ["date", "run_id", "vertical", "url_key"], rule: firstWins,
    admission: admitCurrentContract(CounterfactualScoreRowContract),
  }),
  "feed-health": declareDoorLedger("feed-health", {
    key: ["run_id", "feed_id"], rule: preferring(preferAnsweredFeedHealth),
    admission: admitCurrentContract(FeedHealthRowContract),
  }),
  "seen": declareDoorLedger("seen", {
    key: ["url_key", "first_seen_run"], rule: firstWins, admission: admitCurrentContract(SeenRowContract), dateless: true,
  }),
  "published": declareDoorLedger("published", {
    key: ["url_key", "published_on", "item_id"], rule: firstWins,
    admission: admitCurrentContract(StrictPublishedRowContract), dateless: true,
  }),
  "run-shards": declareDoorLedger("run-shards", {
    key: ["date", "run_id"], rule: runShards, admission: admitCurrentContract(runShardsContract),
  }),
  "council-run-records": declareDoorLedger("council-run-records", {
    key: ["date", "run_id", "judge_id", "evaluation_step", "work_part_index"], rule: firstWins,
    admission: councilRunRecordsAdmission,
  }),
  "pages-publications": declareDoorLedger("pages-publications", {
    key: ["date", "workflow_run_id", "workflow_run_attempt"], rule: firstWins,
    admission: admitCurrentContract(PagesPublicationRowContract),
  }),
  "live-telemetry-runs": declareDoorLedger("live-telemetry-runs", {
    key: ["date", "workflow_run_id", "workflow_run_attempt"], rule: firstWins,
    admission: admitCurrentContract(LiveTelemetryRunRowContract),
  }),
  "story-grouping": declareDoorLedger("story-grouping", {
    key: ["date"], rule: preferring(preferNewestStoryGrouping), admission: admitCurrentContract(StoryGroupingRowContract),
  }),
  "story-clusters": declareDoorLedger("story-clusters", {
    key: ["date", "observation_revision"], rule: storyClusterObservations, admission: storyClustersAdmission,
  }),
  "selected-top-stories": declareDoorLedger("selected-top-stories", {
    key: ["date", "run_id", "position"], rule: firstWins, admission: admitCurrentContract(SelectedTopStoryRowContract),
  }),
  "selection-runs": declareDoorLedger("selection-runs", {
    key: ["date", "run_id"], rule: firstWins, admission: admitCurrentContract(SelectionRunRowContract),
  }),

  // The hand marks are not on the judge bridge: they have their own key and rule.
  "holdout-pairs": declareDoorLedger("holdout-pairs", {
    key: ["left_url", "right_url"], rule: preferring(preferLatestHoldoutMark),
    admission: admitCurrentContract(SimilarityHoldoutPairContract), dateless: true,
  }),
  "canary-runs": declareDoorLedger("canary-runs", {
    key: ["date", "run_id", "canary_id"], rule: firstWins,
    admission: { contracts: [CanaryRunRowContract, ...CanaryRunRowReadContracts.slice(1)], keepRecordedVersion: true },
  }),
  "canary-verdicts": declareDoorLedger("canary-verdicts", {
    key: ["date", "canary_run_id", "canary_id"], rule: firstWins,
    admission: {
      contracts: [CanaryVerdictRowContract, ...CanaryVerdictRowReadContracts.slice(1)], keepRecordedVersion: true,
    },
  }),
  "pair-verdicts": declareDoorLedger("pair-verdicts", {
    key: pair.settleKey, rule: firstWins, admission: admitCurrentContract(SimilarityPairRowContract),
  }),
  "threshold-history": declareDoorLedger("threshold-history", {
    key: threshold.settleKey, rule: firstWins,
    // The row's own preprocess drops the retired columns; naming them lets a file that still holds them be read.
    admission: {
      contracts: [SimilarityThresholdRowContract], migrate: { retired: RETIRED_THRESHOLD_COLUMNS },
      keepRecordedVersion: true,
    },
  }),
} satisfies LedgerDeclarations;
