/** Count the classifications and publishers of a single published edition. */
import taxonomy from '../../../../../config/taxonomy.json' with { type: 'json' };
import type { ClassificationBucket, ClassificationLiveDay } from './classification-series';
import type { DigestViewItem } from '$lib/payload/types';
import { dayMonth } from '$lib/format';

type ClassifiedItem = Pick<
	DigestViewItem,
	'article_kind' | 'sentiment' | 'section_id' | 'source_name' | 'tags' | 'stances' | 'introduced_by_run'
>;

/** The part of a published day these counts read; a page-projected day and a committed one both fit. */
export interface ClassifiedDay {
	date: string;
	items: readonly ClassifiedItem[];
	runs?: readonly { n: number }[] | null;
}

const STANCE_IDS = taxonomy.stance_axes
	.filter((axis) => axis.status === 'active')
	.map((axis) => axis.id);

function increment(counts: Record<string, number>, key: string) {
	if (Object.hasOwn(counts, key)) counts[key] += 1;
	else Object.defineProperty(counts, key, { value: 1, enumerable: true, writable: true });
}

function bucket(date: string, run: number | null, items: readonly ClassifiedItem[]): ClassificationBucket {
	const categories: Record<string, number> = {};
	const sentiment: Record<string, number> = {};
	const sections: Record<string, number> = {};
	const tags: Record<string, number> = {};
	const publishers: Record<string, number> = {};
	const stances = Object.fromEntries(STANCE_IDS.map((axis) => [axis, {} as Record<string, number>]));

	for (const item of items) {
		increment(categories, item.article_kind ?? 'unclassified');
		increment(sentiment, item.sentiment ?? 'unclassified');
		increment(sections, item.section_id ?? 'unclassified');
		increment(publishers, item.source_name || 'Unknown publisher');
		for (const tag of new Set(item.tags ?? [])) increment(tags, tag);
		for (const axis of STANCE_IDS) {
			const value = item.stances?.find((stance) => stance.axis === axis)?.value;
			increment(stances[axis]!, value ?? 'unclassified');
		}
	}

	return {
		day: date,
		key: run === null ? date : `${date}-run-${run}`,
		label: `${dayMonth(date)}${run === null ? '' : `, run ${run}`}`,
		run,
		total: items.length,
		categories,
		sentiment,
		sections,
		tags,
		publishers,
		stances
	};
}

export function projectClassificationDay(day: ClassifiedDay): ClassificationLiveDay {
	const { date, items } = day;
	const byRun = new Map<number, ClassifiedItem[]>();
	for (const item of items) {
		const run = item.introduced_by_run;
		if (typeof run !== 'number') continue;
		const list = byRun.get(run);
		if (list) list.push(item);
		else byRun.set(run, [item]);
	}
	const runs = [...new Set((day.runs ?? []).map(({ n }) => n).filter(Number.isInteger))]
		.sort((left, right) => left - right)
		.map((run) => bucket(date, run, byRun.get(run) ?? []));
	return { date, day: bucket(date, null, items), runs };
}
