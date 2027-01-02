/** Which one row does each other published ledger hold, so the fixture can pack it? */
import { COUNTERFACTUAL_SCORE_ROW_VERSION } from '../../../packages/common-contracts/src/schemas/counterfactual-scores-row.schema';
import { deriveUrlKey } from '../../../packages/common-contracts/src/schemas/primitives';
import { PUBLISHED_ROW_SCHEMA_VERSION } from '../../../packages/common-contracts/src/schemas/published-row.schema';
import { SEEN_ROW_VERSION } from '../../../packages/common-contracts/src/schemas/seen-row.schema';
import { SELECTED_TOP_STORY_ROW_VERSION } from '../../../packages/common-contracts/src/schemas/selected-top-story-row.schema';
import { SELECTION_RUN_ROW_VERSION } from '../../../packages/common-contracts/src/schemas/selection-run-row.schema';
import { SUMMARY_QUALITY_RATING_ROW_VERSION } from '../../../packages/common-contracts/src/schemas/summary-quality-rating-row.schema';
import { THINKLE_RUNS_ROW_VERSION } from '../../../packages/common-contracts/src/schemas/thinkle-runs-row.schema';
import { UNIT_SCORE_ALGORITHM_VERSION } from '../../../packages/common-contracts/src/unit-score-algorithm-version';
import { DATE, FIXTURE_SHA, fixtureWriter, SCORE_RUN_ID } from './declare-canary-day';
import { readRepoJson } from './read-canary-settings';
import { topicLedgerRows } from './file-topic-tree';
import {
	fileLedgerWrites, fileRunRecords, PACKED_LEDGERS, type LedgerName, type LedgerWrite
} from './run-canary-programs';

const PAGES_RECORDS = 'services/pages-publication/src/write-fixture-records.ts';
const LIVE_RECORDS = 'services/live-telemetry/src/write-fixture-records.ts';
const GARDENER_RECORDS = 'services/gardener/src/write-fixture-records.ts';
const COUNCIL_FIXTURES = ['a-selection-that-ran-no-model.json', 'a-part-that-raised.json'];

const URL_KEY = deriveUrlKey('https://canary.example.com/published-ledger');

// The ledger writer checks each record against its contract, under the stamp the fixture carries.
function councilRecords() {
	return COUNCIL_FIXTURES.map((name) => ({
		...readRepoJson(`tests/fixtures/contracts/council-run-record/${name}`) as object,
		date: DATE, run_id: SCORE_RUN_ID, started_at: `${DATE}T22:04:11Z`
	}));
}

const selection = {
	date: DATE, run_id: SCORE_RUN_ID, digest_revision: 1, digest_sha256: 'a'.repeat(64),
	assembly_git_sha: FIXTURE_SHA, algorithm: 'centroid-cluster-and-watchlist',
	algorithm_version: UNIT_SCORE_ALGORITHM_VERSION, selection_config_sha256: 'c'.repeat(64)
};

const selectionRun = {
	...selection, version: SELECTION_RUN_ROW_VERSION,
	selection_mode: 'api', items_in: 8, selected_count: 3, real_reason_count: 2, from_yesterday_count: 0,
	under_leading_min: false, eligible_items: 6, candidate_count: 5, yesterday_overflow_count: 0,
	eligible_multi_outlet_clusters: 2, selected_multi_outlet_clusters: 1, omitted_band_low: 1,
	omitted_truncated: 1, omitted_clock_not_feed: 0, omitted_folded_into_cluster: 0, omitted_degenerate_text: 0,
	omitted_boilerplate_cluster: 0, omitted_no_reason: 1, omitted_desk_full: 1, omitted_source_cap: 0,
	omitted_cluster_cap: 0, omitted_subject_cap: 0, omitted_block_full: 1, cutoff_score: 0.15,
	best_uncapped_omitted_score: 0.12, capped_above_cutoff_count: 1, best_capped_score: 0.45
};

const leadStory = {
	...selection, version: SELECTED_TOP_STORY_ROW_VERSION,
	leads_selected: 3, reach_term: 0, today_term: 0, freshness_term: 0.15, article_term: 0, watched_term: 0,
	also_covered_by: 0, faithful_outlets_today: 1, newsrooms_today: 1, story_newsrooms: 1, freshness: 1,
	from_yesterday: false, from_desk_fallback: false, primary_subject_id: null
};

/** One lead of each kind of reason the console names: covered by outlets, a shared subject, a desk fallback. */
const leadStories = [
	{
		...leadStory, position: 1, item_id: 'ai-01', desk: 'ai', source_id: 'canary-wire',
		cluster_anchor_item_id: 'ai-01', score: 0.61, rank_score: 1.5, reach_term: 0.19, today_term: 0.12,
		article_term: 0.15, also_covered_by: 3, faithful_outlets_today: 3, newsrooms_today: 4, story_newsrooms: 5,
		age_hours: 2, reason_kind: 'multi-outlet-cluster'
	},
	{
		...leadStory, position: 2, item_id: 'world-01', desk: 'world', source_id: 'canary-press',
		cluster_anchor_item_id: 'world-01', score: 0.325, rank_score: 1.2, article_term: 0.075, watched_term: 0.1,
		age_hours: 3.5, reason_kind: 'shared-subject', primary_subject_id: 'grid-storage'
	},
	{
		...leadStory, position: 3, item_id: 'energy-01', desk: 'energy', source_id: 'canary-energy',
		cluster_anchor_item_id: 'energy-01', score: 0.15, rank_score: 1.15, age_hours: 5,
		reason_kind: 'desk-fallback', from_desk_fallback: true
	}
];

/** One passed run, so the console's Thinkle panels have a day to draw. */
const thinkleRun = {
	version: THINKLE_RUNS_ROW_VERSION, date: DATE, run_id: SCORE_RUN_ID, status: 'passed', block_reason: null,
	items_in_day: 12, items_set_aside: 4, items_eligible: 8, items_sent: 2, pick_by: 'model', picks: ['ai-01'],
	pick_reason: 'The new rule promises speed but adds a second form to every single request.',
	written_item_id: 'world-01', writes: 2, names_flagged: 0, is_satire: true, punches_down: false,
	funny: 2 / 3, bite: 1, clarity: 1, fit: 1, composite: 0.88, writer_model: 'canary-model', judge_model: 'canary-model',
	seconds_rank: 1, seconds_pick: 700, seconds_write: 750, seconds_judge: 400, items_screened: 8, seconds_screen: 300,
	stories: [
		{
			item_id: 'ai-01', title: 'Faster permits will need one extra form', event_id: null, rank: 1, shown_position: 2,
			factors: [{ name: 'coverage', value: 0.5 }, { name: 'contradiction', value: 1 }], score: 0.7, rating: 1
		},
		{
			item_id: 'world-01', title: 'Ferry timetable to be reviewed again', event_id: null, rank: 2, shown_position: 1,
			factors: [{ name: 'coverage', value: 0.3 }, { name: 'contradiction', value: 0 }], score: 0.3, rating: 1 / 3
		}
	]
};

/** One rated article and its run's self-check, filed under the council identity that will file them. */
const ratingArticle = {
	version: SUMMARY_QUALITY_RATING_ROW_VERSION, date: DATE, run_id: SCORE_RUN_ID, case_kind: 'article',
	item_id: 'ai-01', digest_run_id: SCORE_RUN_ID, length_bucket: 'medium', judge_model_id: 'canary-model',
	instrument_id: 'canary-instrument', consistency: 1, informativeness: 1, coherence: 2, fluency: 2,
	sentences_total: 5, sentences_unsupported: 1, key_facts_total: 5, key_facts_kept: 3,
	consistency_reason: 'Says 500 jobs were cut; the article says 50.',
	informativeness_reason: 'Misses that the ruling takes effect in March.', coherence_reason: null,
	fluency_reason: null, missed_faults: null, skip_reason: null
};
const ratingSelfCheck = {
	...ratingArticle, case_kind: 'self_check', item_id: 'world-01', length_bucket: null, consistency: 2,
	informativeness: 2, sentences_total: 4, sentences_unsupported: 0, key_facts_total: 4, key_facts_kept: 4,
	consistency_reason: null, informativeness_reason: null, missed_faults: []
};

function publishedRows(): Partial<Record<LedgerName, readonly object[]>> {
	return {
		'council-run-records': councilRecords(),
		'counterfactual-scores': [{
			version: COUNTERFACTUAL_SCORE_ROW_VERSION, date: DATE, run_id: SCORE_RUN_ID, vertical: 'ai',
			url_key: URL_KEY, taken: true, lens_id: 'war', lens_bonus: 0.1, lens_multiplier: 1.25,
			score_committed: 0.5, score_counterfactual: 0.525
		}],
		seen: [{ version: SEEN_ROW_VERSION, url_key: URL_KEY, first_seen_at: `${DATE}T05:00:00Z`, first_seen_run: SCORE_RUN_ID }],
		published: [{ version: PUBLISHED_ROW_SCHEMA_VERSION, url_key: URL_KEY, published_on: DATE, item_id: 'ai-01' }],
		'selection-runs': [selectionRun],
		'selected-top-stories': leadStories,
		'thinkle-runs': [thinkleRun],
		'summary-quality-ratings': [ratingArticle, ratingSelfCheck]
	};
}

/**
 * Give each published ledger one real row: the browser suite reads packed files,
 * and an empty packed ledger proves only that the build did not crash. The other
 * ledgers are filled elsewhere, and three services file their own run records.
 */
export function filePublishedRows(state: string): Partial<Record<LedgerName, number>> {
	const rows = publishedRows();
	const filed: Partial<Record<LedgerName, number>> = {};
	const writes: LedgerWrite[] = [];
	for (const ledger of PACKED_LEDGERS as LedgerName[]) {
		const held = rows[ledger];
		if (held === undefined) continue;
		const writer = fixtureWriter(SCORE_RUN_ID, ledger === 'council-run-records' || ledger === 'summary-quality-ratings'
			? { job: 'save_council_results', producer: 'council.session' }
			: {});
		writes.push({ ledger, covers: DATE, writer, rows: held });
		filed[ledger] = held.length;
	}
	for (const write of topicLedgerRows()) {
		writes.push(write);
		filed[write.ledger] = (filed[write.ledger] ?? 0) + write.rows.length;
	}
	fileLedgerWrites(state, writes);
	filed['pages-publications'] = fileRunRecords(PAGES_RECORDS, state, '--target-sha', FIXTURE_SHA);
	filed['live-telemetry-runs'] = fileRunRecords(LIVE_RECORDS, state);
	filed.gardener = fileRunRecords(GARDENER_RECORDS, state, '--git-sha', FIXTURE_SHA);
	return filed;
}
