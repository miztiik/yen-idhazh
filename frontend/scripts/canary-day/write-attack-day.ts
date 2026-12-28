/** How is the populated day searched, grouped and written with its charts? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	DigestDaySchema, type DigestDay, type DigestItem
} from '../../../packages/common-contracts/src/schemas/digest-day.schema';
import { DATE, SCORE_RUN_ID } from './declare-canary-day';
import { readClusterRecipe, type AppSettings } from './read-canary-settings';
import { askProgram, DIGEST_FIXTURE, runProgram } from './run-canary-programs';

const STORY_GROUPS = 'services/cluster-stories/src/project-story-groups.ts';
const GROUPING_TIMEOUT_MS = 60_000;

type Embeddings = NonNullable<DigestDay['embeddings']>;
type Fold = Pick<DigestItem, 'item_id' | 'same_story_as' | 'also_covered_by' | 'also_ran_earlier'>;

/**
 * The search vectors of the day and its items folded by the committed cluster
 * recipe. Eight items on one desk: nothing here is the same story, so every item
 * reads 0, which is the sentence a reader sees most.
 */
export function searchAttackDay(items: readonly DigestItem[]): { items: DigestItem[]; embeddings: Embeddings } {
	const recipe = readClusterRecipe();
	const { embeddings, title_vectors } = askProgram<{ embeddings: Embeddings; title_vectors: Record<string, number[]> }>(
		DIGEST_FIXTURE, ['encode-search'], {
			date: DATE, titles: recipe.policy.use_title_vectors,
			items: items.map(({ item_id, title, summary }) => ({ item_id, title, summary }))
		}
	);
	const vectors = Object.fromEntries(items.flatMap((item) => {
		const encoded = embeddings.vectors[item.item_id];
		if (encoded === undefined) return [];
		const values = Array.from(new Int8Array(Buffer.from(encoded, 'base64')));
		return values.some((value) => value !== 0) ? [[item.item_id, values] as const] : [];
	}));
	if (Object.keys(vectors).length === 0) return { items: [...items], embeddings };
	const { projected_items } = askProgram<{ projected_items: Fold[] }>(STORY_GROUPS, [], {
		date: DATE, cutoff: `${DATE}T23:59:59Z`,
		items: items.map((item) => ({
			item_id: item.item_id, vertical: item.vertical, section_id: item.desk ?? item.vertical,
			source_url: item.source_url, source_id: item.source_id, source_name: item.source_name,
			title: item.title, summary: item.summary, published_at: item.published_at,
			time_source: item.time_source, band: item.band, truncated: item.truncated,
			rank_score: item.rank_score, introduced_by_run: item.introduced_by_run, carried_by: item.carried_by,
			article_kind: item.article_kind, source_kind: item.source_kind ?? null
		})),
		full_vectors: vectors, title_vectors, same_story: recipe.policy,
		group_identical_titles: recipe.group_identical_titles,
		allow_undated_same_day: recipe.allow_undated_same_day, window_hours: recipe.window_hours
	}, GROUPING_TIMEOUT_MS);
	const folds = new Map(projected_items.map((entry) => [entry.item_id, entry]));
	return { items: items.map((item) => ({ ...item, ...folds.get(item.item_id)! })), embeddings };
}

/** Write the populated day, its charts and pictures, and read back the bytes that were written. */
export function writeAttackDay(
	out: string, items: readonly DigestItem[], embeddings: Embeddings, visuals: AppSettings['visuals']
): { day: DigestDay; bytes: Buffer } {
	const at = `${DATE}T06:00:00Z`;
	const drawn = (desk: string) => items.filter((item) => (item.desk ?? item.vertical) === desk).length;
	const day = DigestDaySchema.parse({
		date: DATE, generated_at: at, partial: false, items_planned: items.length, items_failed: 0,
		retention_window_months: -1,
		runs: [{ n: 1, at, items_added: items.length, run_id: SCORE_RUN_ID }],
		// A starved desk, so the page has the thin-desk sentence to draw. Energy
		// has no feed of its own: its one story is AI's by address.
		verticals: [
			{
				id: 'ai', display_name: 'AI', count: items.length, desk_count: drawn('ai'),
				considered: 40, too_old: 31, below_feed_floor: false
			},
			{ id: 'energy', display_name: 'Energy', count: 0, desk_count: drawn('energy') }
		],
		items, embeddings,
		leads: [{ item_id: items[0]!.item_id, reason: "Published in today's digest." }]
	});
	runProgram(DIGEST_FIXTURE, ['write-days', out], { days: [day], manifests: [], visuals });
	const bytes = readFileSync(join(out, ...DATE.split('-'), 'digest.json'));
	return { day: DigestDaySchema.parse(JSON.parse(bytes.toString('utf8'))), bytes };
}
