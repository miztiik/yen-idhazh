/** Which stored columns may a panel query name, for each ledger it reads? */
import type { CollectionPruneRow } from '../../../../../packages/common-contracts/src/schemas/collection-prune-row.schema.ts';
import type { CanaryRunRow } from '../../../../../packages/common-contracts/src/schemas/model-guardrails-canary-run.schema.ts';
import type { CanaryVerdictRow } from '../../../../../packages/common-contracts/src/schemas/model-guardrails-canary-verdict.schema.ts';
import type { CouncilRunRecord } from '../../../../../packages/common-contracts/src/schemas/council-worker.schema.ts';
import type { RowIdentity } from '../../../../../packages/common-contracts/src/schemas/envelope.schema.ts';
import type { EvalRow } from '../../../../../packages/common-contracts/src/schemas/eval-row.schema.ts';
import type { FeedHealthStateRow } from '../../../../../packages/common-contracts/src/schemas/feed-health-state.schema.ts';
import type { CorpusReceiptRow } from '../../../../../packages/common-contracts/src/schemas/harvest-corpus-run-row.schema.ts';
import type {
	HostFingerprintRow,
	LegacyHostFingerprintRow
} from '../../../../../packages/common-contracts/src/schemas/host-fingerprint.schema.ts';
import type { ItemHealthRow } from '../../../../../packages/common-contracts/src/schemas/item-health-row.schema.ts';
import type { LiveTelemetryRunRow } from '../../../../../packages/common-contracts/src/schemas/live-telemetry-runs-row.schema.ts';
import type { PagesPublicationRow } from '../../../../../packages/common-contracts/src/schemas/pages-publications-row.schema.ts';
import type { RunShardsRow } from '../../../../../packages/common-contracts/src/schemas/run-shards-row.schema.ts';
import type { SelectedArticleRow } from '../../../../../packages/common-contracts/src/schemas/selected-article.schema.ts';
import type { RejectedArticleRow } from '../../../../../packages/common-contracts/src/schemas/rejected-article.schema.ts';
import type { SelectedTopStoryRow } from '../../../../../packages/common-contracts/src/schemas/selected-top-story-row.schema.ts';
import type { SelectionRunRow } from '../../../../../packages/common-contracts/src/schemas/selection-run-row.schema.ts';
import type { StoryClustersRow } from '../../../../../packages/common-contracts/src/schemas/story-clusters-row.schema.ts';
import type { StoryGroupingRow } from '../../../../../packages/common-contracts/src/schemas/story-grouping-row.schema.ts';
import type { TaskPerformanceRow } from '../../../../../packages/common-contracts/src/schemas/task-performance.schema.ts';
import type { ThinkleRunsRow } from '../../../../../packages/common-contracts/src/schemas/thinkle-runs-row.schema.ts';
import type { TopicMetricsRow } from '../../../../../packages/common-contracts/src/schemas/topic-metrics-row.schema.ts';
import type { TreeSettingTrialsRow } from '../../../../../packages/common-contracts/src/schemas/tree-setting-trials-row.schema.ts';
import type { SimilarityPairRow } from '../../../../../packages/common-contracts/src/similarity-judge/pair-row.ts';
import type { SimilarityThresholdRow } from '../../../../../packages/common-contracts/src/similarity-judge/threshold-row.ts';
import type { Predicate } from '../../data/slice-shapes';
import type { PanelQuery } from './window';

/** Identity cells the ledger writer stores beside a row. */
type Writer<K extends keyof RowIdentity> = Pick<RowIdentity, K>;

interface StoredRows {
	'canary-runs': CanaryRunRow;
	'canary-verdicts': CanaryVerdictRow;
	'council-run-records': CouncilRunRecord | RowIdentity;
	'feed-health-state': FeedHealthStateRow;
	gardener: CollectionPruneRow | RowIdentity;
	'harvest-corpus-runs': CorpusReceiptRow;
	'host-fingerprint': HostFingerprintRow | LegacyHostFingerprintRow | Writer<'attempt' | 'unit_id'>;
	'item-health': ItemHealthRow | Writer<'attempt'>;
	'live-telemetry-runs': LiveTelemetryRunRow;
	'pages-publications': PagesPublicationRow;
	'pair-verdicts': SimilarityPairRow | Writer<'attempt'>;
	'run-shards': RunShardsRow;
	'selected-articles': SelectedArticleRow;
	'rejected-articles': RejectedArticleRow;
	'selected-top-stories': SelectedTopStoryRow;
	'selection-runs': SelectionRunRow;
	'story-clusters': StoryClustersRow;
	'story-grouping': StoryGroupingRow;
	'summary-quality-evals': EvalRow;
	'task-performance': TaskPerformanceRow | Writer<'attempt' | 'unit_id'>;
	'thinkle-runs': ThinkleRunsRow;
	'threshold-history': SimilarityThresholdRow | Writer<'attempt'>;
	'topic-metrics': TopicMetricsRow;
	'tree-setting-trials': TreeSettingTrialsRow;
}

type KeysOf<T> = T extends unknown ? keyof T : never;
type ColumnOf<L extends keyof StoredRows> = KeysOf<StoredRows[L]> & string;

type DeclaredFor<L extends keyof StoredRows> = Omit<PanelQuery, 'ledger' | 'columns' | 'where' | 'coalescedFrom'> & {
	readonly ledger: L;
	readonly columns: readonly ColumnOf<L>[];
	readonly where?: readonly (Predicate & { readonly column: ColumnOf<L> })[];
};

/** A panel query as written: its ledger is known and every column belongs to that ledger's row. */
export type DeclaredPanelQuery = { [L in keyof StoredRows]: DeclaredFor<L> }[keyof StoredRows];
