/** What do the accepted grouping observations say about the selected UTC window? */
import type { Row } from '../../data/ledger';
import { isDay } from '../../data/slice-shapes';

export const GROUPING_ALGORITHMS = ['guarded-centroid'] as const;
export const TITLE_VECTOR_STATUSES = ['disabled', 'empty', 'built'] as const;

const COUNT_FIELDS = [
	'items_published', 'items_grouping_eligible', 'items_folded', 'groups_with_folds', 'largest_group_size'
] as const;

type CountField = (typeof COUNT_FIELDS)[number];
export type GroupingReading = Record<CountField, number> & {
	date: string;
	algorithm: (typeof GROUPING_ALGORITHMS)[number];
	algorithm_version: string;
	grouping_config_sha256: string;
	title_vector_status: (typeof TITLE_VECTOR_STATUSES)[number];
};

function isReading(row: Row): row is Row & GroupingReading {
	return isDay(row.date) && isDay(row.algorithm_version) &&
		GROUPING_ALGORITHMS.some((name) => row.algorithm === name) &&
		TITLE_VECTOR_STATUSES.some((name) => row.title_vector_status === name) &&
		typeof row.grouping_config_sha256 === 'string' && /^[a-f0-9]{64}$/.test(row.grouping_config_sha256) &&
		COUNT_FIELDS.every((field) => {
			const value = row[field];
			return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
		});
}

export function groupingReadings(rows: readonly Row[]): GroupingReading[] | null {
	const days = new Map<string, GroupingReading>();
	for (const row of rows) {
		if (!isReading(row) || days.has(row.date)) return null;
		const { items_published: published, items_grouping_eligible: eligible, items_folded: folded,
			groups_with_folds: groups, largest_group_size: largest } = row;
		if (folded + groups > eligible || eligible > published ||
			(folded === 0 ? groups !== 0 || largest !== 0 :
				groups < 1 || groups > folded || largest < 1 + Math.ceil(folded / groups) ||
				largest > folded - groups + 2)) return null;
		days.set(row.date, row);
	}
	return [...days.values()].sort((one, other) => one.date.localeCompare(other.date));
}

export function groupingSetup(row: GroupingReading): string {
	return `${row.algorithm} ${row.algorithm_version}, settings ${row.grouping_config_sha256}`;
}

function groupedArticles(row: GroupingReading): number {
	return row.items_folded + row.groups_with_folds;
}

export function groupingDays(rows: readonly GroupingReading[], dates: readonly string[]) {
	const byDay = new Map(rows.map((row) => [row.date, row]));
	return dates.map((date) => {
		const row = byDay.get(date);
		const measured = row !== undefined && row.items_grouping_eligible > 0 ? row : null;
		return {
			date, published: row?.items_published ?? null, assessed: row?.items_grouping_eligible ?? null,
			grouped: measured === null ? null : groupedArticles(measured),
			groups: measured?.groups_with_folds ?? null, largest: measured?.largest_group_size ?? null
		};
	});
}

export function summarizeGrouping(rows: readonly GroupingReading[]) {
	let grouped = 0, assessed = 0, published = 0;
	let largest: GroupingReading | null = null;
	for (const row of rows) {
		grouped += groupedArticles(row);
		assessed += row.items_grouping_eligible;
		published += row.items_published;
		if (row.largest_group_size > 0 && (largest === null ||
			row.largest_group_size > largest.largest_group_size ||
			(row.largest_group_size === largest.largest_group_size && row.date > largest.date))) largest = row;
	}
	return { grouped, assessed, published, largest, share: assessed > 0 ? grouped / assessed : null };
}
