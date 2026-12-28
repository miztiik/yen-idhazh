/** Shapes the published payload carries, mirroring `DigestDay`. */
import type { DigestContentLabels, DigestSectionList } from '@idhazh/common-contracts/schemas/digest-content-labels';
import type { DigestLeadReasonKind } from '@idhazh/common-contracts/schemas/digest-day';

export type ConfidenceBand = 'high' | 'medium' | 'low';
export type SourceForm = 'article' | 'abstract' | 'unknown';
/** Retired kind tokens are historical metadata, never reader capabilities. */
export type VisualKind = 'chart' | 'whowhat' | 'none';

export type BandReason =
	| 'unsupported_number'
	| 'not_scored'
	| 'lead_missing'
	| 'hedge_dropped'
	| 'faithfulness';

/** Which clock an item's `published_at` came from. `unknown` means neither the
 * feed nor our own first sight gave a time, so the item carries none. */
export type TimeSource = 'feed' | 'first_seen' | 'unknown';

export interface DigestVisual {
	/** Absent on older served days, where ItemVisual keeps the chart reader path. */
	kind?: VisualKind | null;
	state: string;
	/** Where this visual's marks are, relative to `frontend/public/`. Null where
	 * the compile landed and the write did not, and **absent** on a day published
	 * before the file existed - both readings are the same one: no data carried,
	 * never an empty chart. */
	data_path?: string | null;
	alt: string | null;
}

/** One thing a drawing puts on the page, mirroring `VisualData`.
 *
 * A mark is one entry in one channel - a bar's name or a bar's length, never
 * both halves of a bar - which is what gives a channel a length of its own.
 * Figures cite a source or derivation. A model label declares its own origin. */
export interface VisualMark {
	mark_id: string;
	text: string | null;
	time: string | null;
	value: string | null;
	unit: string | null;
	source_text: string | null;
	element_id: string | null;
	derived: DerivedValue | null;
	label_source?: 'model' | null;
}

/** Closed arithmetic provenance over original source elements, never request evidence. */
export interface DerivedValue {
	function: 'count' | 'sum' | 'share_of_declared_whole' | 'convert' | 'negative_magnitude';
	version: string;
	inputs: string[];
	value: string;
	unit: string | null;
	source_unit?: string | null;
	unit_table_version?: string | null;
	bin_lower: string | null;
	bin_upper: string | null;
}

/** Which marks fill which channel. Every role a key, an unused one empty. */
export interface VisualEncoding {
	category: string[];
	quantity: string[];
	quantity_x: string[];
	time: string[];
	series: string[];
	size: string[];
	bins: string[];
	entity: string[];
	event_label: string[];
}

export interface VisualWhole {
	element_id: string;
	text: string;
}

export interface AxisTitles {
	x: string;
	y: string;
	size?: string | null;
}

/** One published visual's marks, as `digest/<Y>/<M>/<D>/<item_id>.json` holds them.
 *
 * Fetched rather than inlined, and checked by `refusedVisualData` in
 * `./drawing` before anything is drawn from it. `renderer_version` is what the
 * page checks it knows: the drawing contract can move, and a page that guessed
 * at a later one would draw a chart from data that means something else. */
export interface VisualData {
	version: string;
	item_id: string;
	type: string;
	renderer_version: string;
	histogram_unit: string | null;
	histogram_unit_table_version: string | null;
	declared_whole_element_id: string | null;
	declared_whole: VisualWhole | null;
	title: string | null;
	caption: string | null;
	axis_titles?: AxisTitles | null;
	emphasized_mark_id: string | null;
	marks: VisualMark[];
	encoding: VisualEncoding;
}

export interface DigestItem extends Partial<DigestContentLabels> {
	item_id: string;
	vertical?: string;
	title: string;
	source_url: string;
	source_id: string;
	source_name: string;
	published_at: string | null;
	summary: string;
	lenses?: string[];
	events: string[];
	entities: string[];
	band: ConfidenceBand;
	band_reason: BandReason | null;
	source_form: SourceForm;
	reader_note: string | null;
	truncated: boolean;
	visual: DigestVisual | null;
	introduced_by_run: number;
	updated_at: string | null;
	// Optional because every day published before 2026-08-25 omits the key entirely.
	updated_by_run?: number | null;
	// The five below are optional for the same reason: every day published before
	// 2026-08-31 omits them. Absent and null both mean unknown. Never read an
	// absent `carried_by` as 0 or an absent `on_front_page` as false - that turns
	// a fact the run never recorded into a claim about the story.
	carried_by?: number | null;
	watchlist_hit?: boolean | null;
	on_front_page?: boolean | null;
	rank_score?: number | null;
	time_source?: TimeSource | null;
	// The duplicate pass, absent on every day published before 2026-09-01. 0 means
	// only one of our sources carried the story; null means the pass could not tell,
	// and prints nothing rather than a claim.
	also_covered_by?: number | null;
	/** The item the default view draws for this story. Null on the one that is drawn.
	 * A collapsed item is still in the payload, still has its anchor and still has
	 * its archive entry - it is not drawn, not removed. */
	same_story_as?: string | null;
	/** Which other newsrooms ran this story, by name, strongest first.
	 *
	 * Derived by the projector rather than carried by the committed day, so it is
	 * absent on a committed payload read straight off disk and present on every
	 * served day. Absent and empty both mean no publisher stack is drawn. Capped,
	 * so it is never the whole of `also_covered_by` - the card prints the
	 * difference as a remainder. */
	covered_by?: DigestCoverage[] | null;
	/** The newsrooms that ran this same story on an earlier published day.
	 *
	 * Absent and empty both mean nothing earlier matched. It folds nothing: the
	 * story keeps its own card, and each entry is one more name in the stack,
	 * dated, pointing at that day's page. */
	also_ran_earlier?: EarlierStory[] | null;
	/** Newsrooms that ran this story on the last earlier day it ran. Only the kept
	 * story carries it; absent and null mean unknown, or that it did not run before. */
	newsrooms_previous_day?: number | null;
	/** Newsrooms over today's group and the whole group on the last earlier day the
	 * story ran. Only the kept story carries it; absent and null mean unknown. */
	story_newsrooms?: number | null;
	/** The topic the day publishes this story under, absent on every day published
	 * before 2026-09-12. `vertical` is the word the carrying feed declares about
	 * itself and is what `item_id` is addressed from; this is where the story is
	 * read. Absent and null both mean nothing relabelled it, and a page falls back
	 * to `vertical` - never to a topic of its own. Use `deskOf`. */
	desk?: string | null;
	/** The one other topic this story has a claim to, absent on every day published
	 * before 2026-09-13. It never equals the topic the day filed the story under,
	 * so a story names at most two. Absent and null both mean nothing named a
	 * second one - never "this story has no second topic".
	 *
	 * **Nothing draws it yet, and that is deliberate rather than an oversight.** A
	 * topic's pill count is a promise about what its page lists, so the number and
	 * the list widen in one change or neither does. Until then `deskOf`,
	 * `deskCount` and the page filter all answer for the topic a story is filed
	 * under, and this is placement data the backend reads. */
	secondary_desk?: string | null;
	/** Config-defined story format assigned in Turn 1, absent on older days. */
	article_kind?: string | null;
	/** Main-subject outcome sentiment assigned in Turn 1, absent on older days. */
	sentiment?: string | null;
	/** Effective post-gate political stances per active axis, absent on older days. */
	stances?: DigestStance[] | null;
}

/** One effective post-gate political stance assignment on a published story. */
export interface DigestStance {
	axis: string;
	value: string;
}

/** One other newsroom that ran the same story, and the way in to its piece.
 *
 * The link is to OUR page for that piece, never straight out to the publisher: a
 * reader who wanted the publisher's version is one more click away, and a reader
 * who wanted ours has not lost it. Mirrors `DigestCoverageSchema` in
 * `packages/common-contracts/src/schemas/digest-view.schema.ts`. */
export interface DigestCoverage {
	source_name: string;
	item_id: string;
}

/** One newsroom that ran this same story on an EARLIER published day.
 *
 * Carried by the committed item rather than derived by the projector, because a
 * projector sees one day and cannot look a name up on another. The card prints
 * it as one more name in the stack, saying which day, and links to that day. */
export interface EarlierStory {
	date: string;
	item_id: string;
	source_name: string;
}

export interface DigestRunRef {
	n: number;
	at: string;
	items_added: number;
	run_id?: string | null;
}

export interface DigestVerticalRef {
	id: string;
	display_name: string;
	/** Every story whose carrying feed declares this vertical, a duplicate the day
	 * grouped behind another included - that pass unpublishes nothing, so this is
	 * the payload's own count and not what the default view draws.
	 *
	 * It is NOT what the page shows where a story was relabelled onto another
	 * topic. `desk_count` is. Read it through `deskCount`, never directly. */
	count: number;
	/** Every story the day publishes under this topic, which is the number a reader
	 * sees. Absent on every day published before 2026-09-12, and equal to `count`
	 * on a day nothing relabelled. Absent means unknown and falls back to `count`. */
	desk_count?: number | null;
	// Why this vertical ran what it ran. Absent on every day published before
	// 2026-09-02, and the three are absent or present together. Absent means
	// unknown, never 0, which would claim the sources offered it nothing. All
	// three are vertical facts and sit beside `count`, because a feed declares a
	// vertical and never a desk.
	/** Distinct addresses the sources offered this vertical, less what the day had
	 * already published or already failed on. Not an upper bound on `count`: each
	 * run counts its own pool and the stories accumulate across runs. */
	considered?: number | null;
	/** Of those, how many were older than the pipeline's age gate. */
	too_old?: number | null;
	/** Some run today found fewer live sources than this vertical's floor. Published
	 * for the operator surfaces; no reading page draws a sentence from it, because
	 * how many of our feeds answered is a fact about our pipeline. */
	below_feed_floor?: boolean | null;
}

/** One of the day's leading stories, and the sentence saying why it leads.
 *
 * The story itself is in `items` like every other one, so the block adds a way
 * in and removes nothing. There is no position field: a number beside a story
 * implies a score we would then owe the reader an explanation for. */
export interface DigestLead {
	item_id: string;
	reason: string;
	/** Which claim the sentence makes. Absent or null is unrecorded. */
	reason_kind?: DigestLeadReasonKind | null;
	/** The watched subject the sentence names, only for shared-subject and watchlist. */
	reason_subject?: string | null;
	/** UTC instant the story first led this day. Absent or null is unknown. */
	first_led_at?: string | null;
}

export interface DigestEmbeddings {
	model_id: string;
	dimensions: number;
	dtype: 'int8';
	vectors: Record<string, string>;
}

export interface DigestDay {
	version: string;
	date: string;
	generated_at: string;
	partial: boolean;
	items_planned: number;
	items_failed: number;
	retention_window_months: number;
	runs: DigestRunRef[];
	verticals?: DigestVerticalRef[];
	items: DigestItem[];
	/** Optional because every day published before 2026-09-01 omits the key.
	 * Absent and empty both mean the block does not render, which is the
	 * ordinary state of a day with too few stories worth leading. */
	leads?: DigestLead[];
	/** Stories that led earlier this day and no longer do, newest drop-out first. */
	earlier_leads?: DigestLead[];
	embeddings: DigestEmbeddings | null;
}

/** The served visual pointer, mirroring `DigestView`. Older payloads may omit
 * `kind`; those visuals continue through the existing chart reader. */
export type DigestViewVisual = Pick<DigestVisual, 'state' | 'data_path' | 'alt' | 'kind'>;

/** One item as the served day carries it - twenty-five of the published item's
 * fields, every one with a renderer.
 *
 * Derived from `DigestItem` rather than restated, so a field cannot mean one
 * thing in the committed payload and another on the wire. The allow-list that
 * decides which names are here lives in `project.ts`, and the shape is a
 * contract: `DigestViewSchema`, from
 * `packages/common-contracts/src/schemas/digest-view.schema.ts`.
 *
 * `same_story_as` joined the list on 2026-09-16, when the page started folding a
 * group into one card. `covered_by` joined with it and is the one name here the
 * committed day does not carry: the projector derives it from the grouping the
 * day already recorded.
 *
 * Every optional field is optional for the same reason it is on `DigestItem`:
 * a day published before it existed has no value for it, and **absent and null
 * both mean unknown**. Never read an absent `carried_by` as 0 or an absent
 * `on_front_page` as false. */
export type DigestViewItem = Pick<
	DigestItem,
	| 'item_id'
	| 'vertical'
	| 'desk'
	| 'section_id'
	| 'tags'
	| 'title'
	| 'summary'
	| 'reader_note'
	| 'band'
	| 'band_reason'
	| 'truncated'
	| 'source_name'
	| 'source_id'
	| 'source_url'
	| 'published_at'
	| 'time_source'
	| 'carried_by'
	| 'watchlist_hit'
	| 'on_front_page'
	| 'rank_score'
	| 'also_covered_by'
	| 'same_story_as'
	| 'covered_by'
	| 'introduced_by_run'
	| 'lenses'
	| 'article_kind'
	| 'sentiment'
	| 'stances'
	| 'also_ran_earlier'
	| 'newsrooms_previous_day'
	| 'story_newsrooms'
> & { visual: DigestViewVisual | null };

/** `<base>/digest/<YYYY>/<MM>/<DD>/digest.json` - the day a browser fetches.
 *
 * `version` is the contract's own stamp, not the committed day's. A shell that
 * does not recognise it still renders: an unknown key is ignored, and a known
 * key that is absent reads as unknown.
 *
 * **Every day-level fact is optional, and that is the read-side rule rather
 * than a softness.** A service worker keeps a day, so a shell built after
 * 2026-09-09 can be handed a payload written before it, which carries none of
 * them. Absent is unknown: never read an absent `partial` as false, an absent
 * `items_failed` as 0, or an absent `verticals` as a day with no desk. */
export interface DigestView extends Omit<DayForPage, 'date'> {
	version: string;
	date?: string | null;
}

/** What a page needs to draw a day, from whichever carrier brought it.
 *
 * `/` reads a committed `DigestDay` off disk at build time; a dated URL fetches
 * a `DigestView`. The two agree on every name below, and this is the shape the
 * reading components take so neither carrier has to be converted into the
 * other.
 *
 * **`date` is required and the rest of the facts are not.** A page always knows
 * its own date - it is in the address - so a component may lean on it. Every
 * other fact can be absent, because a service worker keeps day payloads and a
 * shell can be handed one written before those names existed. Absent is
 * unknown: never fill one in. */
export interface DayForPage {
	date: string;
	generated_at?: string | null;
	partial?: boolean | null;
	items_planned?: number | null;
	items_failed?: number | null;
	retention_window_months?: number | null;
	runs?: DigestRunRef[] | null;
	verticals?: DigestVerticalRef[] | null;
	sections?: DigestSectionList | null;
	leads?: DigestLead[] | null;
	earlier_leads?: DigestLead[] | null;
	items: DigestViewItem[];
}

/** One published story as the archive's list reads it, mirroring
 * `SearchIndex`.
 *
 * No summary, no source and no band: the entry is what a list needs to name a
 * story, and everything else is one click away on the day page it links to.
 */
export interface SearchIndexEntry {
	date: string;
	item_id: string;
	title: string;
	vertical?: string | null;
	/** Byte offset into the sibling vector file, or null when the story has none.
	 * Nothing reads it yet - the archive list browses, it does not search. */
	vector: number | null;
}

/** `frontend/public/assist/index/<YYYY-MM>.json` - one month of published
 * stories. It is served from `index/<YYYY-MM>.json`, outside the model
 * directory, because browsing must survive that directory being deleted. */
export interface SearchIndex {
	version: string;
	month: string;
	model_id: string;
	dimensions: number;
	dtype: 'int8';
	scale: number;
	entries: SearchIndexEntry[];
}
