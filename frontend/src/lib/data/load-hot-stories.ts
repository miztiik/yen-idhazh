/** Which published stories does the committed hot list mark as hot, as of now? */
import { base } from '$app/paths';
import type { HotStories } from '@idhazh/common-contracts/schemas/hot-stories';

/** Hand-written copies of the contract's path and version, held by tests/contract-copies.spec.ts. */
const HOT_STORIES_PATH = 'topics/hot-stories.json';
const HOT_STORIES_VERSION = '2026-12-28';

const HOUR_MS = 3_600_000;

/** The hot topic or event one story wears, with the instant its counts were taken. */
export type HotPill = HotStories['entries'][number] & { counted_at: string };

/** Each listed story's pill; read it through `findHotPill`. */
export type HotPills = ReadonlyMap<string, HotPill>;

const keyOf = (date: string, itemId: string) => `${date}/${itemId}`;

/** The pill of the story published on `date` under `itemId`, or null. */
export function findHotPill(pills: HotPills | undefined, date: string, itemId: string): HotPill | null {
	return pills?.get(keyOf(date, itemId)) ?? null;
}

/** None while the gate is closed, or once the list is older than it allows. */
function readHotPills(list: HotStories, now: number): HotPills {
	if (list.version !== HOT_STORIES_VERSION || list.gate.open !== true) return new Map();
	if (!(now - Date.parse(list.counted_at) <= list.stale_after_hours * HOUR_MS)) {
		console.warn(`[digest] the hot list counted at ${list.counted_at} is stale, so no story is marked hot`);
		return new Map();
	}
	const entries = new Map(list.entries.map((entry) => [entry.entry_id, { ...entry, counted_at: list.counted_at }]));
	return new Map(
		list.stories.flatMap((story) => {
			const entry = entries.get(story.entry_id);
			return entry === undefined ? [] : [[keyOf(story.date, story.item_id), entry] as const];
		})
	);
}

/** Never rejects: without a readable list, no story is marked hot. */
export async function loadHotPills(signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<HotPills> {
	try {
		const response = await fetcher(`${base}/${HOT_STORIES_PATH}`, { cache: 'no-cache', signal });
		if (!response.ok) {
			console.warn(`[digest] the hot list is not available (${response.status})`);
			return new Map();
		}
		return readHotPills((await response.json()) as HotStories, Date.now());
	} catch (error) {
		if (!signal.aborted) console.warn('[digest] the hot list could not be read', error);
		return new Map();
	}
}
