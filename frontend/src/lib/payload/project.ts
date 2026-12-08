/** The one allow-list: what a day payload keeps when it leaves
 * `frontend/public/`, and what it may never carry out.
 *
 * Two callers used to hold a copy each. `scripts/stage-publication.mjs` writes the
 * staged file a browser fetches, and `lib/server/payload.ts` reads the
 * committed day at build time. Both drop the vector block; only one of them
 * said so, and the list of kept names lived where TypeScript could not see it.
 *
 * **Since 2026-08-31 the shape this module writes is a contract**, generated
 * from `backend/idhazh/contracts/digest_view.py` into
 * `DigestView`. The reason is a consumer we cannot
 * upgrade: a reading route is about to fetch this file, so a reader's cached
 * shell can be older than the payload it reads. `VIEW_VERSION` below is that
 * contract's stamp, and a backend contract test fails if the two drift.
 *
 * **Absent and null normally both mean unknown.** A reader may never
 * fill either with a default - `0` for `carried_by` says no feed carried the
 * story, `false` for `on_front_page` denies a vote nobody counted. The
 * projector writes an explicit null for a key the committed day does not hold,
 * so an older payload and a newer one read the same way. Label variants are
 * the exception: a recorded null section means no membership.
 *
 * **This module imports nothing at run time, and that is a constraint rather
 * than an accident.** `stage-publication.mjs` is run by plain `node` before Vite
 * starts, so it reaches this file through node's own type stripping - on by
 * default since node 22.18, and CI installs the newest 22.x. Stripping erases
 * annotations. It does not resolve a `$lib` alias and it does not supply a
 * missing file extension. So every type below arrives through `import type`,
 * which is erased with the annotations, and no value is imported at all.
 */

import type { DigestSectionList } from '@idhazh/common-contracts/schemas/digest-content-labels';
import type { DigestCoverage, DigestView, DigestViewItem } from './types';

/** Parsed JSON, before anything has been proved about it. */
type Json = Record<string, unknown>;

/** The four names `coverageOf` reads, and nothing else.
 *
 * Narrow on purpose: it is handed raw parsed JSON by `projectDay` and typed
 * items by the build-time reader, and neither carrier should have to be
 * converted into the other to answer one question about the day's grouping.
 */
export interface CoverageSource {
	item_id: string;
	source_name?: unknown;
	rank_score?: unknown;
	same_story_as?: unknown;
}

/** The stamp `DigestView` carries, and the same string
 * `DigestView.schema_version()` returns.
 *
 * It is written into every staged day so a shell can branch on the shape it
 * received. `backend/tests/contracts/` reads this literal out of this
 * file and fails if it and the contract disagree, which is what stops the two
 * halves of one payload drifting across two languages.
 */
export const VIEW_VERSION = '2026-12-08';

/** How many publisher names a served item may carry.
 *
 * Mirrors `COVERAGE_NAMES_MAX` in `backend/idhazh/contracts/digest_view.py`, and
 * a contract test reads this literal out of this file and fails if the two
 * disagree. It is a shape rather than a tuning: the names ride to every reader
 * on every grouped story, and a file written under one cap has to stay readable
 * under another.
 */
export const COVERAGE_NAMES_MAX = 3;

// The served-item projection retains its existing confidence fields for payload
// compatibility; reader components do not display them. `DigestList` scopes and
// filters the list, and `DigestItem` with
// `ItemMeta`, `ItemVisual`, `LensChips`, `ReadAloud` and
// `SourceLink` draws one item. `source_url` is on it because it is the reader's
// way out to the source, which is the most important thing on an item after the
// summary itself.
//
// Eight names joined the original thirteen on 2026-08-31, each with a named
// renderer and each priced. Measured over 11 committed days and 3,733 items,
// `gzip -9` on the compact projection, each name added to the thirteen-field
// case on its own:
//
//   carried_by      +0.94    published_at        +8.29
//   watchlist_hit   +1.12    time_source         +0.99
//   on_front_page   +1.11    introduced_by_run   +1.16
//   rank_score      +1.16    lenses              +1.11
//
// A ninth joined with them and left on 2026-09-24. `key_points` was +93.54 on
// its own, nine tenths of what the nine cost together, and it was here because
// `DigestList` filtered on it - so once a reading route fetched this file rather
// than inlining the day, an absent `key_points` was a thrown TypeError and not
// a narrower filter. The filter reads the title and the summary now, so the
// bytes bought nothing and the name went with the field.
//
// Three names were refused. `events` and `entities` have no renderer and the
// reading-page plan forbids publishing them as reader-facing chips (+1.63 and
// +1.80 B an item). `source_form` has no reader at all (+1.21).
//
// One more joined on 2026-09-01, and it is drawn: `ItemMeta` prints the sentence
// that says how many other sources carried the story, or that only one of ours
// did. Measured 2026-09-01 on Intel Core i7-1265U / Windows 11 over 11 committed
// days and 3,978 items, `gzip -9` on the compact projection, added to the
// twenty-two-field case: 467.49 bytes an item before and 468.24 after, which is
// 0.75 an item.
//
// `introduced_by_run` is the one name here with no renderer. It paid for the
// `Added later today` divider, which was deleted on 2026-09-01 for naming a run
// boundary a reader cannot use. It stays because taking a name OFF this list is
// a change to `DigestView` - the contract, its schema, its version stamp, and
// the read side of every shell already in a browser - and that is a different
// decision from deleting a divider. It costs 1.16 gzipped bytes an item.
//
// Two more joined on 2026-09-16, and they ship together because neither is worth
// anything alone. `same_story_as` is what the page folds on: a story naming
// another is not drawn as its own card. `covered_by` is what makes the fold
// recoverable - the anchor's card prints the other newsrooms by name, and every
// name is a link to that newsroom's own story, which still has its address, its
// archive entry and its month search entry. Shipping the fold without the names
// would put a story behind nothing a reader could see.
//
// `covered_by` is the one name on this list the committed day does not carry.
// `coverageOf` below derives it from the grouping the day already recorded, so a
// day published before the names existed still serves them.
//
// The order is the order the staged file writes its keys in, so a name moved
// here rewrites every staged day.
export const ITEM_FIELDS: readonly string[] = [
	'item_id',
	'vertical',
	'desk',
	'section_id',
	'title',
	'summary',
	'reader_note',
	'band',
	'band_reason',
	'truncated',
	'visual',
	'source_name',
	'source_id',
	'source_url',
	'published_at',
	'time_source',
	'carried_by',
	'watchlist_hit',
	'on_front_page',
	'rank_score',
	'also_covered_by',
	'introduced_by_run',
	'lenses',
	'tags',
	'same_story_as',
	'covered_by',
	'also_ran_earlier',
	'article_kind',
	'sentiment',
	'stances'
];

// The four `ItemVisual` reads. Missing kinds preserve the legacy chart path.
export const VISUAL_FIELDS: readonly string[] = ['state', 'data_path', 'alt', 'kind'];

/** Only charts draw; absent/null kinds are the historical chart encoding. */
export function isChartKind(kind: unknown): boolean {
	return kind === undefined || kind === null || kind === 'chart';
}

// The day-level keys carried over from the committed payload. `version` is the
// other key on a staged day and it is minted rather than copied - the committed
// file's own `version` stamps `DigestDay`, which is a different contract with a
// different changelog.
//
// Nine of them joined `items` on 2026-09-09, and each has a named renderer:
// `date`, `verticals` and `leads` are what `DigestList` draws its heading, its
// topic pills and its leading block from, `runs`, `partial`, `items_planned`,
// `items_failed` and `retention_window_months` are the day notice and the
// footer's promise, and `generated_at` is the revision key `$lib/assist/day.ts`
// has always read and never found. They are here because a dated URL is served
// by one shell that no build wrote a day into, so this file is the only source
// the browser has for any of them.
//
// Measured 2026-09-09 on Intel Core i7-1265U / Windows 11 over the 20 committed
// days and 7,967 items, `gzip -9` over the compact projection: 322 bytes a day
// on average and 478 on the worst day, against 3,657,996 bytes of served days,
// which is 0.18 percent. They cost per DAY where an item field costs per item,
// which is why nine names here are cheaper than one name on the item list.
//
// `items` stays last so the facts land before the array a reader waits on.
export const DAY_FIELDS: readonly string[] = [
	'date',
	'generated_at',
	'partial',
	'items_planned',
	'items_failed',
	'retention_window_months',
	'runs',
	'verticals',
	'sections',
	'leads',
	'items'
];

// Names that may never reach a staged copy, whoever widens the lists above.
// `embeddings` is why this projection exists: it is the vector block, its only
// production reader is the backend's index rebuild, and it was 40.0 percent of
// a day page. `events` and `entities` are bulk no component draws, and the
// reading-page plan puts them out of scope as reader-facing chips.
export const FORBIDDEN_FIELDS: readonly string[] = ['embeddings', 'events', 'entities'];

// The build fails on import rather than shipping a widened payload, because a
// projection that has quietly grown looks exactly like one that has not.
const kept = new Set([...DAY_FIELDS, ...ITEM_FIELDS, ...VISUAL_FIELDS]);
const leaked = FORBIDDEN_FIELDS.filter((name) => kept.has(name));
if (leaked.length > 0) {
	throw new Error(`payload projection: a staged day may never carry ${leaked.join(', ')}`);
}

/** Keep only the named fields, in one fixed order.
 *
 * An absent key becomes an explicit null rather than being left out, so every
 * staged item has the same shape whichever day it was published on - and a
 * reader that must not invent a default sees the same thing either way.
 */
const pick = (source: Json, fields: readonly string[]): Json =>
	Object.fromEntries(fields.map((name) => [name, source[name] ?? null]));

const LEGACY_ITEM_LABELS = ['vertical', 'desk', 'lenses', 'secondary_desk'];
const CURRENT_ITEM_LABELS = ['section_id', 'tags'];

/** Only a missing current label pair permits a legacy fallback. */
export function hasCurrentLabels(item: object): boolean {
	return Object.hasOwn(item, 'section_id') || Object.hasOwn(item, 'tags');
}

export function sectionIdOf(
	item: Pick<DigestViewItem, 'section_id' | 'tags' | 'desk' | 'vertical'>
): string | null {
	return hasCurrentLabels(item) ? item.section_id ?? null : item.desk ?? item.vertical ?? null;
}

function sectionsOf(items: readonly DigestViewItem[]): DigestSectionList {
	const counts = new Map<string, number>();
	for (const item of items) {
		const id = sectionIdOf(item);
		if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	return [...counts].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
		.map(([id, count]) => ({ id, count }));
}

/** What each story in a day carries as its publisher stack, by item id.
 *
 * The same rule as `coverage_names` in
 * `backend/idhazh/contracts/digest_view.py`, and a contract test drives both
 * over one day and compares - two languages cannot be allowed to name two
 * different stacks for one story.
 *
 * One entry per outlet, strongest piece first. Other outlets are listed ahead of
 * the item's own outlet so cross-source corroboration never loses a capped slot
 * to a same-publisher fold, while a same-publisher group still links its folded
 * piece so nothing disappears behind an empty stack.
 *
 * Ordered by `rank_score`, strongest first, with an unscored piece last and
 * `item_id` breaking every tie - a total order, so neither language can sort one
 * day two ways.
 */
export function coverageOf(items: readonly CoverageSource[]): Map<string, DigestCoverage[]> {
	const present = new Set(items.map((item) => item.item_id).filter((id) => typeof id === 'string'));
	const groups = new Map<string, CoverageSource[]>();
	for (const item of items) {
		if (typeof item.item_id !== 'string') continue;
		const named = item.same_story_as;
		// A story naming an anchor this day does not hold is its own group. The page
		// cannot draw a card that is not here, so neither may this list.
		const anchor = typeof named === 'string' && present.has(named) ? named : item.item_id;
		const members = groups.get(anchor);
		if (members) members.push(item);
		else groups.set(anchor, [item]);
	}
	// `rank_score` is `>= 0`, so -1 puts an unscored piece behind every scored one
	// without inventing a score for it.
	const strength = (item: CoverageSource): number =>
		typeof item.rank_score === 'number' && Number.isFinite(item.rank_score) ? item.rank_score : -1;
	const stacks = new Map<string, DigestCoverage[]>();
	for (const members of groups.values()) {
		if (members.length < 2) continue;
		const ranked = [...members].sort(
			(a, b) => strength(b) - strength(a) || String(a.item_id).localeCompare(String(b.item_id))
		);
		for (const item of members) {
			const seen = new Set<string>();
			const otherOutlets: DigestCoverage[] = [];
			const sameOutlet: DigestCoverage[] = [];
			for (const other of ranked) {
				const outlet = other.source_name;
				if (other.item_id === item.item_id || typeof outlet !== 'string' || seen.has(outlet)) {
					continue;
				}
				seen.add(outlet);
				const entry: DigestCoverage = { source_name: outlet, item_id: String(other.item_id) };
				if (outlet === item.source_name) sameOutlet.push(entry);
				else otherOutlets.push(entry);
			}
			stacks.set(
				String(item.item_id),
				[...otherOutlets, ...sameOutlet].slice(0, COVERAGE_NAMES_MAX)
			);
		}
	}
	return stacks;
}

/** One item, as a page renders it.
 *
 * `stack` is the day's answer for this story, because the publisher names are a
 * fact about the day's grouping and not a field on the story - see `coverageOf`.
 */
export function projectItem(item: Json, stack: readonly DigestCoverage[] = []): DigestViewItem {
	if (hasCurrentLabels(item) && (
		!CURRENT_ITEM_LABELS.every((name) => Object.hasOwn(item, name)) ||
		LEGACY_ITEM_LABELS.some((name) => Object.hasOwn(item, name))
	)) {
		throw new TypeError('current labels require section_id and tags without legacy labels');
	}
	const projected = pick(item, ITEM_FIELDS.filter((name) =>
		Object.hasOwn(item, name) ||
		(!CURRENT_ITEM_LABELS.includes(name) && !LEGACY_ITEM_LABELS.includes(name))
	));
	const visual = item.visual;
	projected.visual = visual !== null && typeof visual === 'object' && !Array.isArray(visual) &&
		isChartKind('kind' in visual ? visual.kind : undefined)
		? pick(visual as Json, VISUAL_FIELDS) : null;
	projected.covered_by = stack;
	// Absent on every day published before 2026-09-16, and an absent list is an
	// empty one rather than a null - the field is a list of names and null is not
	// one. Unlike `covered_by` it is copied and never derived: this projector can
	// only see one day, so a name from another day is one it cannot look up.
	projected.also_ran_earlier = item.also_ran_earlier ?? [];
	return projected as DigestViewItem;
}

/** The day, narrowed to its facts and its items and stamped with the shape it is.
 *
 * Compact, where the committed payload is pretty-printed. That indent is worth
 * paying for a file whose diff a person reviews by eye, and not for one a
 * reader downloads.
 *
 * `version` is written first so a file truncated in transit still says what it
 * was meant to be, and the day's facts come before its items so a reader that
 * has the head of the response already has the date, the desks and the notice.
 */
export function projectDay(text: string): string {
	return JSON.stringify(projectDayValue(JSON.parse(text)));
}

/** The browser response and the prerendered seed narrow the same day. */
export function projectDayValue(raw: unknown): DigestView {
	if (raw === null || typeof raw !== 'object' || !('items' in raw) || !Array.isArray(raw.items)) {
		throw new TypeError('the payload holds no item list');
	}
	const day = raw as Json;
	const items: unknown[] = raw.items;
	if (!items.every((item): item is Json & CoverageSource =>
		item !== null && typeof item === 'object' && 'item_id' in item &&
		typeof item.item_id === 'string'
	)) {
		throw new TypeError('the payload holds a story without an address');
	}
	const facts = pick(
		day,
		DAY_FIELDS.filter((name) => name !== 'items' && name !== 'sections' &&
			(name !== 'verticals' || Object.hasOwn(day, name)))
	);
	const stacks = coverageOf(items);
	const projected = items.map((item) => projectItem(item, stacks.get(String(item.item_id)) ?? []));
	return {
		version: VIEW_VERSION,
		...facts,
		sections: sectionsOf(projected),
		items: projected
	};
}
