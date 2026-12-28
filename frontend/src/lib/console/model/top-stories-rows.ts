/** Validate Top stories ledger rows and settle each UTC date to its newest revision. */
import { UNIT_SCORE_ALGORITHM_VERSION } from '../../../../../packages/common-contracts/src/schemas/top-stories-row-provenance.schema';
import type { Row } from '../../data/ledger';
import { isDay } from '../../data/slice-shapes';

/** The five weighted parts of a 0-to-1 lead score, in the order the score adds them. */
export const SCORE_TERM_FIELDS = [
	'reach_term',
	'today_term',
	'freshness_term',
	'article_term',
	'watched_term'
] as const;
export type ScoreTermField = (typeof SCORE_TERM_FIELDS)[number];

/** Whether a row's scores run from 0 to 1; earlier scores had no ceiling and are never compared with them. */
export function scoredFromZeroToOne(row: { algorithm_version: string }): boolean {
	return row.algorithm_version >= UNIT_SCORE_ALGORITHM_VERSION;
}

export const TOP_STORIES_SELECTION_MODES = ['api', 'fallback-legacy'] as const;
export type TopStoriesSelectionMode = (typeof TOP_STORIES_SELECTION_MODES)[number];

export const TOP_STORY_REASON_KINDS = [
	'multi-outlet-cluster',
	'shared-subject',
	'watchlist',
	'carried-by',
	'desk-fallback'
] as const;
export type TopStoryReasonKind = (typeof TOP_STORY_REASON_KINDS)[number];

export const OMISSION_FIELDS = [
	'omitted_band_low',
	'omitted_truncated',
	'omitted_clock_not_feed',
	'omitted_folded_into_cluster',
	'omitted_degenerate_text',
	'omitted_boilerplate_cluster',
	'omitted_no_reason',
	'omitted_desk_full',
	'omitted_source_cap',
	'omitted_cluster_cap',
	'omitted_subject_cap',
	'omitted_block_full'
] as const;
export type OmissionField = (typeof OMISSION_FIELDS)[number];

const API_ONLY_COUNT_FIELDS = [
	'eligible_items',
	'candidate_count',
	'yesterday_overflow_count',
	'eligible_multi_outlet_clusters',
	'selected_multi_outlet_clusters',
	...OMISSION_FIELDS,
	'capped_above_cutoff_count'
] as const;
type ApiOnlyCountField = (typeof API_ONLY_COUNT_FIELDS)[number];

const API_ONLY_FLOAT_FIELDS = [
	'cutoff_score',
	'best_uncapped_omitted_score',
	'best_capped_score'
] as const;
type ApiOnlyFloatField = (typeof API_ONLY_FLOAT_FIELDS)[number];

export type SelectionRunReading = Record<ApiOnlyCountField, number | null> &
	Record<ApiOnlyFloatField, number | null> & {
		date: string;
		run_id: string;
		digest_revision: number;
		selection_mode: TopStoriesSelectionMode;
		algorithm: string;
		algorithm_version: string;
		selection_config_sha256: string;
		items_in: number;
		selected_count: number;
		real_reason_count: number;
		from_yesterday_count: number;
		under_leading_min: boolean;
	};

export type SelectedTopStoryReading = Record<ScoreTermField, number | null> & {
	date: string;
	run_id: string;
	digest_revision: number;
	algorithm_version: string;
	position: number;
	leads_selected: number;
	score: number;
	rank_score: number | null;
	also_covered_by: number | null;
	faithful_outlets_today: number;
	freshness: number;
	age_hours: number | null;
	reason_kind: TopStoryReasonKind;
	from_yesterday: boolean;
	from_desk_fallback: boolean;
	source_id: string;
	primary_subject_id: string | null;
};

export interface SettledSelectionDay {
	date: string;
	settled: SelectionRunReading;
	runsSettled: number;
	earlierBlackouts: number;
	earlierFallbacks: number;
	earlierIssues: number;
}

const SHA256 = /^[a-f0-9]{64}$/;

function isNonEmptyString(value: unknown): value is string {
	return typeof value === 'string' && value.length > 0;
}

function isNonNegInt(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPosInt(value: unknown): value is number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isFiniteNum(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

function isNullableFinite(value: unknown): value is number | null {
	return value === null || isFiniteNum(value);
}

function isValidSelectionRun(row: Row): row is Row & SelectionRunReading {
	if (
		!isDay(row.date) ||
		!isDay(row.algorithm_version) ||
		!isNonEmptyString(row.run_id) ||
		!isNonEmptyString(row.algorithm) ||
		!isPosInt(row.digest_revision) ||
		typeof row.selection_config_sha256 !== 'string' ||
		!SHA256.test(row.selection_config_sha256) ||
		!TOP_STORIES_SELECTION_MODES.some((mode) => row.selection_mode === mode) ||
		!isNonNegInt(row.items_in) ||
		!isNonNegInt(row.selected_count) ||
		!isNonNegInt(row.real_reason_count) ||
		!isNonNegInt(row.from_yesterday_count) ||
		typeof row.under_leading_min !== 'boolean'
	) {
		return false;
	}
	if (
		row.real_reason_count > row.selected_count ||
		row.from_yesterday_count > row.selected_count ||
		row.selected_count > row.items_in ||
		(row.under_leading_min && row.selected_count !== 0)
	) {
		return false;
	}
	if (row.selection_mode === 'fallback-legacy') {
		return (
			API_ONLY_COUNT_FIELDS.every((field) => row[field] === null) &&
			API_ONLY_FLOAT_FIELDS.every((field) => row[field] === null)
		);
	}
	if (
		!API_ONLY_COUNT_FIELDS.every((field) => isNonNegInt(row[field])) ||
		!API_ONLY_FLOAT_FIELDS.every((field) => isNullableFinite(row[field]))
	) {
		return false;
	}
	const r = row as Row & SelectionRunReading;
	const eligible = r.eligible_items!;
	const candidates = r.candidate_count!;
	const eligibilityOmitted =
		r.omitted_band_low! +
		r.omitted_truncated! +
		r.omitted_clock_not_feed! +
		r.omitted_folded_into_cluster! +
		r.omitted_degenerate_text! +
		r.omitted_boilerplate_cluster!;
	if (r.items_in !== eligible + eligibilityOmitted) return false;
	if (eligible !== candidates + r.omitted_no_reason!) return false;
	if (
		r.selected_multi_outlet_clusters! > r.eligible_multi_outlet_clusters! ||
		r.selected_multi_outlet_clusters! > r.selected_count ||
		r.yesterday_overflow_count! > r.from_yesterday_count
	) {
		return false;
	}
	if (r.under_leading_min && r.omitted_block_full! !== 0) return false;
	const diversityOmitted =
		r.omitted_desk_full! +
		r.omitted_source_cap! +
		r.omitted_cluster_cap! +
		r.omitted_subject_cap!;
	const capOmitted = diversityOmitted + r.omitted_block_full!;
	if (!r.under_leading_min && candidates !== r.selected_count + capOmitted) return false;
	if (r.under_leading_min && capOmitted > candidates) return false;
	if (r.capped_above_cutoff_count! > diversityOmitted) return false;
	if (r.selected_count === 0) {
		if (
			r.cutoff_score !== null ||
			r.best_uncapped_omitted_score !== null ||
			r.capped_above_cutoff_count! !== 0 ||
			r.best_capped_score !== null
		) {
			return false;
		}
	} else if (r.cutoff_score === null) {
		return false;
	}
	if (r.omitted_block_full! === 0 && r.best_uncapped_omitted_score !== null) return false;
	if (r.omitted_block_full! > 0 && r.best_uncapped_omitted_score === null) return false;
	if (r.capped_above_cutoff_count! === 0) {
		if (r.best_capped_score !== null) return false;
	} else if (
		r.best_capped_score === null ||
		r.cutoff_score === null ||
		r.best_capped_score <= r.cutoff_score
	) {
		return false;
	}
	return true;
}

export function selectionRunReadings(rows: readonly Row[]): SelectionRunReading[] | null {
	const seen = new Set<string>();
	const valid: SelectionRunReading[] = [];
	for (const row of rows) {
		if (!isValidSelectionRun(row)) return null;
		const key = `${row.date}\0${row.run_id}`;
		if (seen.has(key)) return null;
		seen.add(key);
		valid.push(row);
	}
	return valid;
}

function isValidSelectedTopStory(row: Row): row is Row & SelectedTopStoryReading {
	return (
		isDay(row.date) &&
		isNonEmptyString(row.run_id) &&
		isPosInt(row.digest_revision) &&
		isDay(row.algorithm_version) &&
		isPosInt(row.position) &&
		isPosInt(row.leads_selected) &&
		row.position <= row.leads_selected &&
		isFiniteNum(row.score) &&
		isNullableFinite(row.rank_score) &&
		SCORE_TERM_FIELDS.every((field) => {
			const term = row[field];
			return term === null || (isFiniteNum(term) && term >= 0);
		}) &&
		(row.also_covered_by === null || isNonNegInt(row.also_covered_by)) &&
		isPosInt(row.faithful_outlets_today) &&
		isFiniteNum(row.freshness) &&
		row.freshness >= 0 &&
		(row.age_hours === null || (isFiniteNum(row.age_hours) && row.age_hours >= 0)) &&
		TOP_STORY_REASON_KINDS.some((kind) => row.reason_kind === kind) &&
		typeof row.from_yesterday === 'boolean' &&
		typeof row.from_desk_fallback === 'boolean' &&
		isNonEmptyString(row.source_id) &&
		(row.primary_subject_id === null || isNonEmptyString(row.primary_subject_id))
	);
}

export function selectedTopStoryReadings(rows: readonly Row[]): SelectedTopStoryReading[] | null {
	const seen = new Set<string>();
	const valid: SelectedTopStoryReading[] = [];
	for (const row of rows) {
		if (!isValidSelectedTopStory(row)) return null;
		const key = `${row.date}\0${row.run_id}\0${row.position}`;
		if (seen.has(key)) return null;
		seen.add(key);
		valid.push(row);
	}
	return valid;
}

export function selectionSetup(
	row: Pick<SelectionRunReading, 'algorithm' | 'algorithm_version' | 'selection_config_sha256'>
): string {
	return `${row.algorithm} ${row.algorithm_version}, settings ${row.selection_config_sha256}`;
}

export function compareRunOrder(
	one: Pick<SelectionRunReading, 'digest_revision' | 'run_id'>,
	other: Pick<SelectionRunReading, 'digest_revision' | 'run_id'>
): number {
	return other.digest_revision - one.digest_revision || other.run_id.localeCompare(one.run_id);
}

export function settleSelectionDays(rows: readonly SelectionRunReading[]): SettledSelectionDay[] {
	const byDay = new Map<string, SelectionRunReading[]>();
	for (const row of rows) {
		const list = byDay.get(row.date);
		if (list === undefined) byDay.set(row.date, [row]);
		else list.push(row);
	}
	const settled: SettledSelectionDay[] = [];
	for (const [date, runs] of byDay) {
		const ordered = [...runs].sort(compareRunOrder);
		const newest = ordered[0];
		let earlierBlackouts = 0;
		let earlierFallbacks = 0;
		for (const earlier of ordered.slice(1)) {
			if (earlier.items_in > 0 && earlier.selected_count === 0) earlierBlackouts += 1;
			if (earlier.selection_mode === 'fallback-legacy') earlierFallbacks += 1;
		}
		settled.push({
			date,
			settled: newest,
			runsSettled: ordered.length,
			earlierBlackouts,
			earlierFallbacks,
			earlierIssues: earlierBlackouts + earlierFallbacks
		});
	}
	return settled.sort((one, other) => one.date.localeCompare(other.date));
}
