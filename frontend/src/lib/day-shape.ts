/** How a day's items are laid out, as arithmetic.
 *
 * Separate from the component for the same reason the run strip's axis is:
 * the rules here are decisions - which topic pills stay on the row, which of
 * the day's leads the page can actually reach, and what order the stream runs
 * in - and a decision is worth testing without a browser.
 *
 * Nothing here removes or hides an item. `orderByTime` re-orders and the set it
 * returns is the set it was given, which `frontend/tests/item-time.spec.ts`
 * asserts.
 */

import { AUTO_DISCOVERED_DESKS, sectionLabel } from './payload/desks';
import { tagFilterFields } from './payload/lenses';
import { clockUtc } from './format';
import type { DayForPage, DigestCoverage, DigestLead, DigestRunRef, DigestVerticalRef, DigestViewItem } from './payload/types';

export { sectionIdOf as deskOf } from './payload/project';

/** A known run total is for the whole edition, including stories with no section. */
export function publishedStoryCount(runs: DayForPage['runs']): number | null {
	if (!Array.isArray(runs) || runs.length === 0 ||
		!runs.every((run) => Number.isSafeInteger(run?.items_added) && run.items_added >= 0)) return null;
	return runs.reduce((sum, run) => sum + run.items_added, 0);
}

/** A clock or a known shorter run history can prove age, never byte equality. */
export function olderEdition(
	candidate: Pick<DayForPage, 'generated_at' | 'runs'>,
	held: Pick<DayForPage, 'generated_at' | 'runs'>
): boolean {
	const candidateAt = Date.parse(candidate.generated_at ?? '');
	const heldAt = Date.parse(held.generated_at ?? '');
	if (Number.isFinite(candidateAt) && Number.isFinite(heldAt) && candidateAt !== heldAt) {
		return candidateAt < heldAt;
	}
	const next = candidate.runs;
	const prior = held.runs;
	if (!Array.isArray(next) || !Array.isArray(prior) || next.length === 0 || next.length >= prior.length) {
		return false;
	}
	const matches = (a: DigestRunRef, b: DigestRunRef): boolean =>
		a?.n === b?.n && (a?.run_id && b?.run_id
			? a.run_id === b.run_id : typeof a?.at === 'string' && a.at === b?.at);
	return next.every((run) => prior.some((old) => matches(run, old)));
}

/** Prefer actual section membership; retain the legacy shortfall facts separately. */
export function sectionsForPage(day: Pick<DayForPage, 'sections' | 'verticals'>): DigestVerticalRef[] | null {
	const legacy = day.verticals ?? null;
	if (day.sections == null) {
		return legacy?.filter((ref) => deskCount(ref) > 0).map((ref) => ({
			...ref, display_name: sectionLabel(ref.id, ref.display_name)
		})) ?? null;
	}
	const recorded = new Map((legacy ?? []).map((ref) => [ref.id, ref]));
	return day.sections.map(({ id, count }) => {
		const ref = recorded.get(id);
		return {
			...ref, id, display_name: sectionLabel(id, ref?.display_name),
			count: ref?.count ?? count, desk_count: count
		};
	});
}

/** How many stories a topic shows, which is not always how many its feeds carried.
 *
 * `count` is stories whose carrying feed declares this vertical; `desk_count` is
 * stories the day publishes under the name. A page draws the second, and falls
 * back to the first for a day published before that number existed - where the
 * two were the same thing. */
export function deskCount(ref: DigestVerticalRef): number {
	return ref.desk_count ?? ref.count;
}

/** One entry of the leading block, as the component draws it. */
export interface LeadingStory {
	item_id: string;
	title: string;
	reason: string;
}

/** The topic row split into the pills that stay out and the pills that fold away. */
export interface PillSplit {
	/** On the row, biggest desk first. */
	shown: DigestVerticalRef[];
	/** Inside the disclosure, in the same order the row reads. */
	folded: DigestVerticalRef[];
}

/** The topic row in the order it is read, and the pills that fold away.
 *
 * **The row leads with the desk holding most of today.** That is what a way in
 * is for. It replaces the payload's alphabetical order, which told a reader
 * what the desks are called and nothing about what is running.
 *
 * **A desk only passes a desk it is ahead of by `moveMin` stories.** The row is
 * redrawn at every publish, so without a margin a one-story lead moves a
 * control the reader is pointing at, and the reason it moved is a difference
 * too small to read off the counts on the pills. With the margin the reason is
 * always visible: the desk in front is ahead by at least `moveMin`, and the
 * numbers on the pills say so. Below the margin the payload's own order stands,
 * which is why a smaller count can sit ahead of a bigger one - measured
 * 2026-09-13 over the 23 committed days carrying all five desks, that is one
 * adjacent pair in 92 at the committed margin of 2, and it reads 1 ahead of 2.
 *
 * This is the answer to the objection this docstring used to record. Ordering
 * by raw count was refused because a topic would move between two days for a
 * reason a reader cannot see. The margin is what answers it; wanting the
 * feature never did.
 *
 * **It is arithmetic over the payload, never a measurement of the row.** One
 * order is computed in the backend and published (`frontend.md`), so a row that
 * measured itself on the reader's device could disagree with the order the
 * payload carries, and two readers of one shared link would see two pages. The
 * page this draws is not prerendered - `/[date]/` and `/[date]/[vertical]/`
 * both set `ssr = false` - so prerendering is not the reason and never was.
 *
 * **The topic the reader is on is always on the row.** Folding it away would
 * hide the only mark saying where they are, and it is the one pill they came
 * for.
 *
 * **A curated desk is never folded away; an auto-created one may be.** A desk a
 * person put in `config/taxonomy.json` is a promise the site makes. A desk a
 * model proposed is a suggestion, and hiding a suggestion costs a reader
 * nothing. `AUTO_DISCOVERED_DESKS` is empty today, so nothing folds on any real
 * day and the fixtures are what drive that branch.
 *
 * Nothing here bounds how tall the row gets: `limit` caps only the auto-created
 * desks, so the row's height is the length of `config/taxonomy.json`, and
 * adding a desk there is the only thing that changes it.
 *
 * Both halves read `deskCount`, because the row is deciding which topics a
 * reader sees most of - and the number on a pill is the number of stories that
 * pill leads to.
 */
export function splitPills(
	verticals: DigestVerticalRef[],
	active: string | null,
	limit: number,
	moveMin: number,
	auto: ReadonlySet<string> = AUTO_DISCOVERED_DESKS
): PillSplit {
	const row = [...verticals];
	// An insertion sort rather than a comparator: "ahead by a margin" is not a
	// total order, and `Array.sort` given one returns whatever the engine feels
	// like. Each swap here is a desk passing one desk it genuinely beats.
	const margin = Math.max(moveMin, 1);
	for (let i = 1; i < row.length; i += 1) {
		for (let j = i; j > 0 && deskCount(row[j]) - deskCount(row[j - 1]) >= margin; j -= 1) {
			[row[j - 1], row[j]] = [row[j], row[j - 1]];
		}
	}
	const keep = Math.max(limit, 1);
	const shown: DigestVerticalRef[] = [];
	const folded: DigestVerticalRef[] = [];
	for (const vertical of row) {
		const stays = shown.length < keep || !auto.has(vertical.id) || vertical.id === active;
		(stays ? shown : folded).push(vertical);
	}
	return { shown, folded };
}

/** A thin desk's shortfall, in the two numbers its sentence needs. */
export interface DeskShortfall {
	/** Distinct stories the sources offered this desk today. */
	offered: number;
	/** How many of those were too old to run. */
	tooOld: number;
}

/** Why this desk is thin, or null where there is nothing worth saying.
 *
 * Three clauses, and all three have to hold. A sentence under every desk is a
 * column of absences pretending to be information, so the rule has to refuse
 * more often than it fires.
 *
 * 1. **The desk is thin** - at or under `thinMax` stories, which is one page of
 *    the stream. Above it the reader is scrolling, not wondering.
 * 2. **Something was rejected for age.** With nothing dropped there is no
 *    reason to name, and "the sources had three stories" is a fact with no
 *    explanation attached.
 * 3. **The sources offered more than the desk ran.** `considered` is counted
 *    per run and the day's stories accumulate across runs, so it is not an
 *    upper bound on `count` - and a sentence saying the sources offered fewer
 *    stories than the page is showing reads as a broken number.
 *
 * A day published before the counts existed carries none of them, and absent is
 * unknown rather than zero: it fires nothing.
 *
 * All three clauses read `count` and not `deskCount`, and that is deliberate.
 * `considered` and `too_old` are counted per FEED, and a feed declares a
 * vertical - so the only number they can honestly be weighed against is the
 * vertical's own. Comparing what the sources offered a vertical against what a
 * desk published would put two different sets either side of the same sentence.
 */
export function deskShortfall(
	desk: DigestVerticalRef | undefined,
	thinMax: number
): DeskShortfall | null {
	if (!desk) return null;
	const offered = desk.considered;
	const tooOld = desk.too_old;
	if (offered === undefined || offered === null) return null;
	if (tooOld === undefined || tooOld === null) return null;
	if (desk.count > thinMax) return null;
	if (tooOld < 1) return null;
	if (offered <= desk.count) return null;
	return { offered, tooOld };
}

/** The needle a field is really filtering by, or null while it is too short.
 *
 * One letter narrows nothing - measured 2026-09-01 over the 12 committed days
 * and 4,203 story titles, the median single letter is in 80.2 percent of them
 * and `e` is in 99.8 percent - so a list that redraws on the first keystroke is
 * work the reader watches for no answer. `ui.filter_min_chars` is where the
 * threshold lives, and this is the one place that reads it, so the day page and
 * the archive cannot come to disagree about when a field starts filtering.
 *
 * The floor of 1 is not defensive: a caller handing this a zero would turn an
 * empty box into a filter that matches everything and prints a count, which
 * reads as a filter that is on.
 */
export function filterNeedle(query: string, minChars: number): string | null {
	const needle = query.trim().toLowerCase();
	return needle.length >= Math.max(minChars, 1) ? needle : null;
}

/** One run of a story's text, and whether the field's needle is what it is.
 *
 * A part rather than a string, because the mark is drawn by slicing text into
 * nodes. Nothing here produces markup.
 */
export interface TextPart {
	text: string;
	/** True where the needle sits, which is what gets a `<mark>` around it. */
	hit: boolean;
}

/** A story's text, split where the needle sits, so a card can mark it.
 *
 * **It returns text and never markup, and that is the whole point.** The needle
 * is untrusted reader text and the story is untrusted payload text, so building
 * a `<mark>` by wrapping one in the other and handing the result to `{@html}`
 * would make every headline this site publishes a script tag waiting for a
 * matching query. The caller renders each part as a text node and puts the tag
 * around the ones that hit, so neither side is ever parsed as markup
 * (`CLAUDE.md` Guardrail #11).
 *
 * The needle arrives already lowercased and trimmed from `filterNeedle`; the
 * text does not, so the search is done on a lowered copy and every part is
 * sliced out of the original. A reader sees their own capitalisation marked,
 * not a lowercased echo of it.
 *
 * A null or empty needle is one part with no hit, which is the ordinary page:
 * the caller draws the string it was always drawing and pays one array.
 */
export function markParts(text: string, needle: string | null): TextPart[] {
	if (needle === null || needle === '') return [{ text, hit: false }];
	const haystack = text.toLowerCase();
	const parts: TextPart[] = [];
	let at = 0;
	for (;;) {
		const found = haystack.indexOf(needle, at);
		if (found < 0) break;
		if (found > at) parts.push({ text: text.slice(at, found), hit: false });
		parts.push({ text: text.slice(found, found + needle.length), hit: true });
		at = found + needle.length;
	}
	if (parts.length === 0) return [{ text, hit: false }];
	if (at < text.length) parts.push({ text: text.slice(at), hit: false });
	return parts;
}

/** A day's stories with the two things the page asks about them over and over.
 *
 * **Built once per day, read once per keystroke.** A needle arrives lowercase
 * and a story's text does not, so a filter has to lower one side of every
 * comparison - and the day's side is the same answer on every letter. On the
 * 601-story day of 2026-08-31 that was a little over 3,600 strings rebuilt per
 * keystroke for an answer that had not changed since the day loaded.
 *
 * Measured 2026-09-06 on a 12th Gen Intel Core i7-1265U, Windows 11, node
 * 24.12.0, over a built 601-story day and 40 keystrokes, 10 timed repetitions
 * after 2 discarded: a keystroke's selection work went from a median 0.254 ms
 * to 0.112 ms - 56 percent less, and 0.14 ms of it back per letter. Whole-run
 * medians were 10.2 ms (6.4 to 12.9) and 4.5 ms (4.3 to 6.3). Building the
 * index costs a median 0.4 ms (0.3 to 0.5) and is paid once. These are small
 * numbers on a fast machine; what matters is that the part that grew with the
 * day is now paid when the day changes rather than when a reader types.
 *
 * **It takes the list rather than holding one.** A reading route seeds its
 * document with the head of the day and fetches the rest, so an index captured
 * once at mount would narrow the seed for ever and hide everything that landed
 * afterwards, with nothing on screen saying so. `DigestList` derives it from
 * the list the page is holding, so it is rebuilt when that list changes.
 */
export interface DayIndex<T extends DigestViewItem = DigestViewItem> {
	/** The stories, in the order the page draws them. */
	items: T[];
	/** Each story's searchable text, lowercased: its title, then its summary, in
	 * that order.
	 *
	 * **Kept as separate strings and never joined.** A join turns the end of one
	 * field and the start of the next into a substring, so a needle would match
	 * text no story holds - `frontend/tests/day-list.spec.ts` asserts it cannot.
	 */
	fields: string[][];
	/** Where each story sits in `items`, by id. */
	at: Map<string, number>;
}

/** The day, prepared for the two questions a filter and a link keep asking. */
export function indexDay<T extends DigestViewItem>(items: T[]): DayIndex<T> {
	const fields: string[][] = [];
	const at = new Map<string, number>();
	for (let row = 0; row < items.length; row += 1) {
		const item = items[row];
		const lowered = [item.title.toLowerCase(), item.summary.toLowerCase(), ...tagFilterFields(item)];
		fields.push(lowered);
		// First wins, which is what a scan down the day would have found. A
		// payload cannot hold one id twice, so this only decides what happens if
		// one ever does - and quietly pointing at the second copy is worse than
		// pointing at the one a reader scrolling would reach first.
		if (!at.has(item.item_id)) at.set(item.item_id, row);
	}
	return { items, fields, at };
}

/** What the page shows, and where the two stories it has to point at landed. */
export interface Shortlist<T extends DigestViewItem = DigestViewItem> {
	/** How many stories the needle kept, before read state hid any. This is the
	 * number beside the filter box, and it is counted rather than collected -
	 * the list it would have built is never drawn. */
	matched: number;
	/** The stories the page would show, in draw order. */
	visible: T[];
	/** Where each of the day's published leads landed in `visible`, ascending.
	 * A lead is chosen across the whole day, so it is routinely past the page a
	 * reader has revealed, and the pager has to draw it anyway. */
	pinnedRows: number[];
	/** Where the story a reader's own address named landed in `visible`, or -1
	 * where this page is not showing it. */
	wantedRow: number;
}

/** One pass down the day: what the needle keeps, what read state hides, and
 * where the leads and the addressed story ended up.
 *
 * The four answers used to cost four walks - a filter, a second filter, a
 * `findIndex` and a membership scan - over a list that had just been walked to
 * build it. They are four answers about the same row, so they are collected on
 * the way past it.
 *
 * `hidden` is null rather than an empty set when the reader is not hiding what
 * they have read, so the ordinary case does no lookups at all.
 */
export function shortlist<T extends DigestViewItem>(
	day: DayIndex<T>,
	needle: string | null,
	hidden: ReadonlySet<string> | null,
	pinned: ReadonlySet<string>,
	wanted: string
): Shortlist<T> {
	const visible: T[] = [];
	const pinnedRows: number[] = [];
	let matched = 0;
	let wantedRow = -1;
	for (let row = 0; row < day.items.length; row += 1) {
		if (needle !== null && !day.fields[row].some((field) => field.includes(needle))) continue;
		matched += 1;
		const item = day.items[row];
		if (hidden !== null && hidden.has(item.item_id)) continue;
		const seat = visible.length;
		visible.push(item);
		if (pinned.has(item.item_id)) pinnedRows.push(seat);
		if (wantedRow < 0 && item.item_id === wanted) wantedRow = seat;
	}
	return { matched, visible, pinnedRows, wantedRow };
}

/** The stories the page draws: the prefix it has revealed, plus any lead
 * sitting past it.
 *
 * The prefix is taken rather than filtered for. A filter reads every story in
 * the day to decide the first twelve, so a reader on a long day paid for the
 * whole stream to see one screen of it. `frontend/tests/day-list.spec.ts`
 * counts both: over a built 480-story day the filter reads 480 rows and this
 * reads 12 plus its outlying leads, and quadrupling the day does not move the
 * second number.
 *
 * `initial` holds the first page steady: its outlying leads remain before any
 * later batches, so asking for more never inserts cards above the reader.
 *
 * `leading` is the block the page actually drew, which is a subset of the day's
 * published leads: a topic route and a filter both draw no block, and a lead
 * the reader has hidden drops out of it. `pinnedRows` says where every
 * published lead sits; `leading` says which of them the page is pointing at.
 */
export function revealed<T extends DigestViewItem>(
	visible: readonly T[],
	pinnedRows: readonly number[],
	leading: ReadonlySet<string>,
	shown: number,
	initial: number = shown
): T[] {
	if (leading.size === 0) return visible.slice(0, shown);
	const start = Math.min(initial, shown);
	const drawn = visible.slice(0, start);
	for (const row of pinnedRows) {
		if (row < start) continue;
		const item = visible[row];
		if (leading.has(item.item_id)) drawn.push(item);
	}
	// Leads already on screen keep their seats; continuation goes below them.
	for (const item of visible.slice(start, shown)) {
		if (!leading.has(item.item_id)) drawn.push(item);
	}
	return drawn;
}

/** The day's leads, resolved against the stories this page actually holds.
 *
 * Every entry is an anchor into the stream, so a lead the page cannot reach is
 * a link to nothing. Where that happens the lead is dropped and the rest of the
 * block still draws - degrade, do not fail.
 *
 * It cannot happen today: the reading routes render the whole day, and
 * `DigestDay` refuses a lead naming a story the payload does not hold. It
 * becomes reachable the moment a route draws part of a day, because the leads
 * are chosen across the whole day and are NOT a prefix of the published order.
 */
export function leadingStories(leads: DigestLead[], items: DigestViewItem[]): LeadingStory[] {
	const titles = new Map(items.map((item) => [item.item_id, item.title]));
	return leads
		.filter((lead) => titles.has(lead.item_id))
		.map((lead) => ({
			item_id: lead.item_id,
			title: titles.get(lead.item_id) as string,
			reason: lead.reason
		}));
}

/** The day's stories, newest first by the time the item carries.
 *
 * **This is a re-order and never a filter.** The array it returns holds exactly
 * the items it was handed; a story with no time keeps its place at the end
 * rather than dropping out, because "we could not date this" is not a reason to
 * stop publishing it.
 *
 * The order it replaces is the published one, which until 2026-09-13 was
 * desk-blocked rather than ranked - the whole of one desk, then the whole of the
 * next - so a reader scrolling it met the same desk ninety times before the next
 * one started. The payload now carries one scored order with a frame over its
 * head, so this is re-ordering something defensible rather than rescuing
 * something broken.
 * Nothing editorial is lost by re-ordering it: what the day thinks is important
 * is in the leading block, chosen across the whole day.
 *
 * `item_id` breaks a tie, and it is derived from the story's own address, so
 * two builds of one day agree and nothing about the order can be gamed.
 */
export function orderByTime<T extends Pick<DigestViewItem, 'published_at' | 'item_id'>>(items: T[]): T[] {
	return [...items].sort((left, right) => {
		const a = left.published_at;
		const b = right.published_at;
		if (a !== b) {
			if (!a) return 1;
			if (!b) return -1;
			return a < b ? 1 : -1;
		}
		return left.item_id < right.item_id ? -1 : left.item_id > right.item_id ? 1 : 0;
	});
}

/** The stories this page folds behind another story's card.
 *
 * A story that names another as its story is not drawn as its own card. The
 * anchor draws one card and prints the other newsrooms by name, each name a link
 * to the story folded behind it.
 *
 * **Three stories are never folded, and each exclusion is the difference between
 * a fold and the bug that pulled the collapse the first time.**
 *
 * - `keep` - the story the reader's own address named. `/<date>/#<item id>` is a
 *   published address, so a folded story whose address resolved to nothing would
 *   be unreachable through every route while its address still existed. Unfolded,
 *   the pager reaches it, the browser focuses it, and a publisher name is a link
 *   that lands.
 * - A story whose anchor is not in `items`. On a topic page the two halves of a
 *   group can sit on different desks, and folding a story behind a card this page
 *   does not draw would take it off the page with nothing to find it by.
 * - Every story, when `draw` is false. That is the revert path, and it is
 *   `ui.draw_same_story`.
 */
export function foldedMembers(
	items: readonly DigestViewItem[],
	draw: boolean,
	keep: string
): Set<string> {
	const folded = new Set<string>();
	if (!draw) return folded;
	const present = new Set(items.map((item) => item.item_id));
	for (const item of items) {
		const anchor = item.same_story_as;
		if (!anchor || item.item_id === keep) continue;
		if (present.has(anchor)) folded.add(item.item_id);
	}
	return folded;
}

/** One reachable folded story in a card's publisher stack. */
export interface FoldedCoverage extends DigestCoverage {
	readonly title?: string;
	readonly disambiguator?: string;
}

/** Build the complete reachable folded-story stack per grouped item on a page.
 *
 * Preserves the served `coverageOf` ordering for the leading distinct other-outlet
 * slots so the inline preview matches `covered_by`, then appends every remaining
 * other-outlet and repeat-outlet member in rank order so no folded story is
 * left unreachable behind a static count.
 */
export function fullCoverageStacks(
	items: readonly Pick<
		DigestViewItem,
		'item_id' | 'source_name' | 'title' | 'rank_score' | 'same_story_as' | 'published_at'
	>[]
): Map<string, FoldedCoverage[]> {
	const present = new Set(items.map((item) => item.item_id));
	const groups = new Map<string, typeof items[number][]>();
	for (const item of items) {
		const named = item.same_story_as;
		const anchor = typeof named === 'string' && present.has(named) ? named : item.item_id;
		const members = groups.get(anchor);
		if (members) members.push(item);
		else groups.set(anchor, [item]);
	}
	const strength = (item: { rank_score?: number | null }): number =>
		typeof item.rank_score === 'number' && Number.isFinite(item.rank_score) ? item.rank_score : -1;

	const stacks = new Map<string, FoldedCoverage[]>();
	for (const members of groups.values()) {
		if (members.length < 2) continue;
		const ranked = [...members].sort(
			(a, b) => strength(b) - strength(a) || a.item_id.localeCompare(b.item_id)
		);
		for (const item of members) {
			const seenOutlets = new Set<string>();
			const firstOtherOutlets: typeof ranked = [];
			const firstSameOutlet: typeof ranked = [];
			const repeatPieces: typeof ranked = [];
			for (const other of ranked) {
				if (other.item_id === item.item_id) continue;
				if (!seenOutlets.has(other.source_name)) {
					seenOutlets.add(other.source_name);
					if (other.source_name === item.source_name) firstSameOutlet.push(other);
					else firstOtherOutlets.push(other);
				} else {
					repeatPieces.push(other);
				}
			}
			const ordered = [...firstOtherOutlets, ...firstSameOutlet, ...repeatPieces];
			const outletTotals = new Map<string, number>();
			for (const entry of ordered) {
				outletTotals.set(entry.source_name, (outletTotals.get(entry.source_name) ?? 0) + 1);
			}
			const outletSeen = new Map<string, number>();
			const usedLabels = new Set<string>();
			stacks.set(
				item.item_id,
				ordered.map((other) => {
					const totalForOutlet = outletTotals.get(other.source_name) ?? 1;
					const occurrence = (outletSeen.get(other.source_name) ?? 0) + 1;
					outletSeen.set(other.source_name, occurrence);
					let disambiguator: string | undefined;
					if (totalForOutlet > 1) {
						const clock = other.published_at ? clockUtc(other.published_at) : '';
						const candidate = clock !== '' ? clock : `#${occurrence}`;
						const key = `${other.source_name}|${candidate}`;
						disambiguator = usedLabels.has(key) ? `${candidate} #${occurrence}` : candidate;
						usedLabels.add(`${other.source_name}|${disambiguator}`);
					}
					return {
						source_name: other.source_name,
						item_id: other.item_id,
						...(other.title ? { title: other.title } : {}),
						...(disambiguator !== undefined ? { disambiguator } : {})
					};
				})
			);
		}
	}
	return stacks;
}
