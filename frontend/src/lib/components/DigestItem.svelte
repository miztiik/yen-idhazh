<script lang="ts">
	/** One item. Three levels of hierarchy and no fourth.
	 *
	 * A card on the page ground, carrying a hairline and no shadow at rest. The
	 * surface and the edge do the separating; one step of elevation and a
	 * warmer edge arrive on hover and on focus to say that these lines belong
	 * together. Nothing moves - the title is a heading rather than a link, so a
	 * rise would promise a click the card does not answer.
	 *
	 * Read is carried three ways and only one of them is brightness. The source
	 * mark on the leading edge is filled when unread and hollow when read, which
	 * is an area difference and survives a cheap panel and sunlight. The title
	 * steps one down the ramp and loses a weight - never further, because a
	 * dimmed item reads as "you cannot have this" rather than "you already had
	 * this". And a visually-hidden word opens the heading, because a fill and a
	 * font weight are announced to nobody.
	 *
	 * The item's facts sit in two places and the split is by what they are about.
	 * Above the title go the ones a reader uses to decide whether to read it at
	 * all - the mark, the desk, who is speaking, and when. Below the summary go
	 * the claims about the summary itself, and the two things you can do next.
	 *
	 * The fourth fact, when it happened, sat on the day's own time rail from
	 * 2026-09-02 to 2026-09-12. The rail grouped by the hour and left 86.3 percent
	 * of stories with no time at all - 1,218 markers over 8,922 committed stories,
	 * re-measured 2026-09-12 - so the story's own stamp came back here, where every
	 * story has one.
	 */
	import { deskOf, markParts, type FoldedCoverage } from '$lib/day-shape';
	import { itemTime, paragraphsOf, shortDate } from '$lib/format';
	import type { HotPill } from '$lib/data/load-hot-stories';
	import type { DigestViewItem } from '$lib/payload/types';
	import type { NumberFormatConfig } from '$lib/number-format';
	import type { StoryChartGeometryConfig } from '$lib/server/config';
	import { articleKindLabel } from '$lib/payload/classifiers';
	import { sectionLabel } from '$lib/payload/desks';
	import { shownLenses, tagsOf } from '$lib/payload/lenses';
	import { deskTone } from '$lib/reader-tones';
	import ClassifierPills from './ClassifierPills.svelte';
	import ItemMeta from './ItemMeta.svelte';
	import ItemVisual from './ItemVisual.svelte';
	import LensChips from './LensChips.svelte';
	import SourceMark from './SourceMark.svelte';

	let {
		item,
		numberFormat,
		storyChartGeometry,
		chartTickDensity,
		verticalName = null,
		level = 2,
		showVertical = true,
		showMark = true,
		stack = [],
		read = false,
		editionAnchor = true,
		day,
		onDate = '',
		todayUtc = null,
		needle = null,
		hot = null,
		onRead
	}: {
		item: DigestViewItem;
		numberFormat: NumberFormatConfig;
		storyChartGeometry: StoryChartGeometryConfig;
		chartTickDensity: number;
		verticalName?: string | null;
		/** 2 on a flat list, 3 under a topic heading. A skipped level breaks
		 * heading-to-heading navigation. */
		level?: 2 | 3;
		/** False under a topic heading, which already says the topic. */
		showVertical?: boolean;
		showMark?: boolean;
		/** The other newsrooms that ran this story, as links this page can reach.
		 * Empty everywhere a card stands alone - a search result, an archive row -
		 * because a name there would be an anchor to a story that page never drew. */
		stack?: readonly FoldedCoverage[];
		read?: boolean;
		/** A related card links to its edition without taking an anchor on this one. */
		editionAnchor?: boolean;
		/** Set on a search result: the day it was found on, and the link back.
		 * It takes the time slot rather than adding to the line - the two dates
		 * are the same day or one apart, and printing both puts two dates on a
		 * line that already holds four facts. */
		day?: { date: string; href: string };
		/** The edition being read. Empty on a search result, which draws the day
		 * link in this slot instead of a publication timestamp. */
		onDate?: string;
		/** Actual UTC today, supplied by the mounted reading page. Null before
		 * mount keeps the full date instead of guessing from the edition. */
		todayUtc?: string | null;
		/** What the reader's field is narrowing by, already lowercased and trimmed.
		 * Where it sits in the title and the summary is marked, so a reader who cut
		 * 431 stories to twelve can see which word did it rather than re-reading
		 * twelve summaries at a 68-character measure (Susan, 2026-09-24).
		 *
		 * Null is every other page and every other list, and it draws exactly what
		 * was always drawn: `markParts` hands back one unmarked part. */
		needle?: string | null;
		/** The hot topic or event this story wears, on the home page only. */
		hot?: HotPill | null;
		onRead?: () => void;
	} = $props();

	const lenses = $derived(shownLenses(tagsOf(item)));
	const kindLabel = $derived(articleKindLabel(item.article_kind));
	/** The summary's paragraphs. One entry on every day published before
	 * 2026-09-17 and on every short summary written since, so this draws exactly
	 * what a single `<p>` drew before it existed. */
	const summaryParagraphs = $derived(paragraphsOf(item.summary));
	/** The story's own time, or null where there is no number to print.
	 *
	 * Null on `time_source: unknown`, where neither the feed nor our own first
	 * sight gave a time: there is nothing to draw and a word saying so would be a
	 * label with no fact under it. */
	const when = $derived.by(() => {
		if (day || !onDate) return null;
		const time = itemTime(item.published_at, item.time_source, onDate, todayUtc);
		return time.form === 'none' ? null : time;
	});
	/** The topic this story is read under, published beside `data-vertical`.
	 *
	 * `vertical` is the word the carrying feed declares about itself and is what
	 * `item_id` is addressed from, so it is the story's address. The desk is
	 * where the day put the story. Both are on the element rather than one
	 * standing for the other, because they are two different facts - and they
	 * agree on every story nothing relabelled. */
	const desk = $derived(deskOf(item));
	const deskColors = $derived(desk === null ? null : deskTone(desk));
</script>

<!-- One run of the story's own words, with the reader's needle marked where it
     sits. Every part is a text node and the tag goes round the parts that hit,
     so neither the payload nor the query is ever parsed as markup - which is
     the whole reason there is no `{@html}` anywhere near a card (Guardrail #11). -->
{#snippet marked(text: string)}{#each markParts(text, needle) as part, at (at)}{#if part.hit}<mark
				class="hit">{part.text}</mark
			>{:else}{part.text}{/if}{/each}{/snippet}

<article
	id={editionAnchor ? item.item_id : undefined}
	class="item"
	data-band={item.band}
	data-vertical={item.vertical}
	data-desk={desk}
	data-truncated={item.truncated}
	data-read={read}
	data-visual={item.visual?.state ?? 'absent'}
	data-lenses={lenses.length ? lenses.join(' ') : undefined}
	data-story-id={item.item_id}
>
	<div class="item-body">
		<!-- The eyebrow sits flush with the headline and prose below: source mark,
		     desk, lenses, publisher, and time on the leading edge, with outcome and
		     stance classification pills on the trailing edge (wrapping flush left on
		     narrow screens). -->
		<div class="eyebrow" data-item-eyebrow>
			<div class="eyebrow-provenance">
				{#if showMark}
					<SourceMark name={item.source_name} sourceId={item.source_id} {read} />
				{/if}

				{#if showVertical && desk !== null && deskColors !== null}
					<span
						class="topic-chip"
						style:--chip-bg={deskColors.bg}
						style:--chip-text={deskColors.text}>{verticalName ?? sectionLabel(desk)}</span
					>
				{/if}

				{#if lenses.length}
					<span class="lens-group"><LensChips {lenses} /></span>
				{/if}

				<span class="source">
					{item.source_name}
					{#if kindLabel}
						<span class="article-kind"><span aria-hidden="true">&middot;&nbsp;</span>{kindLabel}</span>
					{/if}
				</span>

				{#if day}
					<a href={day.href} class="when hover:underline" data-item-day={day.date}>
						{shortDate(day.date)}
					</a>
				{:else if when}
					<time class="when" datetime={item.published_at ?? undefined} data-item-time={when.form}
						>{when.label}</time
					>
				{/if}
			</div>

			<ClassifierPills sentiment={item.sentiment} stances={item.stances} {hot} />
		</div>

		<div class="prose">
			<svelte:element
				this={`h${level}`}
				class="title mb-3"
				class:font-semibold={!read}
				class:font-normal={read}
				class:text-text={!read}
				class:text-text-secondary={read}
			>
				<!-- The ring and the weight say this to a reader looking at the page and
				     to nobody else. The word is what a screen reader gets. -->
				{#if read}<span class="sr-only">Read. </span>{/if}<span data-read-text="0"
					>{@render marked(item.title)}</span
				>
			</svelte:element>

			{#each summaryParagraphs as paragraph, index (index)}
				<p
					class="summary text-text"
					class:mt-3={index > 0}
					data-item-summary
					data-read-text={index + 1}
					>{@render marked(paragraph)}</p
				>
			{/each}
			{#if item.reader_note}
				<p class="mt-2 text-base text-text-secondary">
					{item.reader_note}
				</p>
			{/if}
		</div>

		<ItemVisual visual={item.visual} {numberFormat} {storyChartGeometry} {chartTickDensity} />
	</div>

	<div class="item-rail">
		<ItemMeta {item} {onDate} {stack} {onRead} />
	</div>
</article>

<style>
	.prose {
		font-size: var(--text-lg);
		/* The text comes off the open web: one unbroken token - a URL, a chemical
		   name, a German compound - is wider than the measure and pushes a
		   scrollbar under the whole column. Breaking the word is the lesser harm,
		   and it is the only thing on this page allowed to break one. */
		overflow-wrap: break-word;
		/* Trades a slower line-breaking pass for no orphan on the last line. The
		   browsers that do not have it keep today's greedy wrapping. */
		text-wrap: pretty;
	}

	/* The display face, on the one line of this card that is a headline. It is
	   already fetched and preloaded for the wordmark, so a title in it costs no
	   byte the reader was not already paying. */
	.title {
		font-family: var(--font-display);
		font-size: var(--text-2xl);
		line-height: var(--leading-2xl);
		letter-spacing: 0;
		text-wrap: wrap;
	}

	.summary {
		font-size: inherit;
		line-height: var(--leading-lg);
	}

	/* Where the reader's own word landed. A tint the accent makes, with the ink
	   left exactly as it was: a browser's default yellow is glare on the dark
	   ground, and recolouring the word itself would give a reader a second thing
	   to read rather than a place to look. The two grounds are far enough apart
	   that one alpha over both is one of them wrong, so `--color-mark` is tuned
	   per theme in `tokens.css` (Susan, 2026-09-24).

	   Inline, with no padding, no radius and no size of its own, so a card
	   carrying a mark lays out to the pixel like a card without one - which is
	   what leaves every measurement the item specs take still true. */
	.hit {
		background: var(--color-mark);
		color: inherit;
	}

	/* All reading surfaces keep the monogram, headline, prose, and footer aligned
	   to one leading column across the full card width. */
	.item {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		row-gap: var(--space-2);
		margin-block-start: var(--space-4);
		padding: var(--story-card-padding);
		border: 1px solid var(--item-edge);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
		transition:
			border-color var(--dur-fast) var(--ease-standard),
			box-shadow var(--dur-fast) var(--ease-standard);
	}

	/* Wraps rather than scrolls. space-between puts provenance left and
	   classification pills right when both fit on one line, and aligns a wrapped
	   classification group flush left under the monogram on narrow screens. */
	.eyebrow {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2) var(--space-3);
		margin-block-end: var(--space-2);
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
	}

	.eyebrow-provenance {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		min-inline-size: 0;
	}

	/* A tinted fill and never an outline: an outline means you can tap it, and
	   the only thing a tap could do here is repeat the filter panel two inches
	   above. It takes a tighter corner radius than lens pills to separate desk
	   and lens at a glance. */
	.topic-chip {
		padding: var(--space-1) var(--space-2);
		border-radius: var(--radius-sm);
		background: var(--chip-bg, var(--tint-accent));
		color: var(--chip-text, var(--color-text-secondary));
		font-weight: 500;
		letter-spacing: 0;
		white-space: nowrap;
	}

	/* One child of the provenance cluster, whatever the item earned. */
	.lens-group {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1);
	}

	/* Who is speaking is the fact this line exists for, so it is the one thing
	   on it that is not tertiary. */
	.source {
		color: var(--color-text-secondary);
	}

	.article-kind,
	.when {
		color: var(--color-text-tertiary);
	}

	/* No shadow at rest: a page of items that all float is a page where nothing
	   is in front of anything either. The elevation is what the pointer and the
	   keyboard buy, and :focus-within earns it for a reader who never uses a
	   pointer at all. */
	.item:hover,
	.item:focus-within {
		border-color: var(--color-accent);
		box-shadow: var(--shadow-md);
	}

	/* The story being read aloud, found at a glance from across a long page. */
	.item:has(:global([data-listen-state]:not([data-listen-state='idle']))) {
		border-color: var(--color-accent);
		background: color-mix(in oklab, var(--color-accent) 5%, var(--color-surface));
		box-shadow: inset 3px 0 0 var(--color-accent);
	}
</style>
