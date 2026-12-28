/** Which of one published day's stories does the committed hot list mark as hot, as of now? */
import { base } from '$app/paths';
import type { HotStories } from '@idhazh/common-contracts/schemas/hot-stories';

/** Hand-written copies of the contract's path and version, held by tests/contract-copies.spec.ts. */
const HOT_STORIES_PATH = 'topics/hot-stories.json';
const HOT_STORIES_VERSION = '2026-12-28';

const HOUR_MS = 3_600_000;

/** The hot topic or event one story wears, with the instant its counts were taken. */
export type HotPill = HotStories['entries'][number] & { counted_at: string };

/** None while the gate is closed, or once the list is older than it allows. */
function readHotPills(list: HotStories, date: string, now: number): Map<string, HotPill> {
	if (list.version !== HOT_STORIES_VERSION || list.gate.open !== true) return new Map();
	if (!(now - Date.parse(list.counted_at) <= list.stale_after_hours * HOUR_MS)) {
		console.warn(`[digest] the hot list counted at ${list.counted_at} is stale, so no story is marked hot`);
		return new Map();
	}
	const entries = new Map(list.entries.map((entry) => [entry.entry_id, { ...entry, counted_at: list.counted_at }]));
	return new Map(
		list.stories.flatMap((story) => {
			const entry = story.date === date ? entries.get(story.entry_id) : undefined;
			return entry === undefined ? [] : [[story.item_id, entry] as const];
		})
	);
}

/** Never rejects: without a readable list, no story is marked hot. */
export async function loadHotPills(
	date: string,
	signal: AbortSignal,
	fetcher: typeof fetch = fetch
): Promise<Map<string, HotPill>> {
	try {
		const response = await fetcher(`${base}/${HOT_STORIES_PATH}`, { cache: 'no-cache', signal });
		if (!response.ok) {
			console.warn(`[digest] the hot list is not available (${response.status})`);
			return new Map();
		}
		return readHotPills((await response.json()) as HotStories, date, Date.now());
	} catch (error) {
		if (!signal.aborted) console.warn('[digest] the hot list could not be read', error);
		return new Map();
	}
}
